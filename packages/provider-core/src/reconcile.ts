import type { CloudResourceKind, CloudResourceStatus } from '@cloudpilot/shared';
import { sanitizeMetadata } from '@cloudpilot/shared';
import type { NormalizedCloudResource } from './types.js';

export interface ExistingInventoryRecord {
  id: string;
  externalId: string;
  kind: CloudResourceKind;
  name: string;
  region: string;
  status: CloudResourceStatus;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
  deletedAt: Date | null;
  providerResourceType?: string | null;
  parentExternalId?: string | null;
  scopeKey?: string | null;
}

export interface ReconcileInventoryOptions {
  /**
   * When specified, upstream deletion reconciliation runs ONLY for rows whose `scopeKey`
   * completed authorized discovery in this sync run.
   */
  completedScopes?: ReadonlySet<string>;
}

export interface ReconciliationResult {
  toCreate: NormalizedCloudResource[];
  toUpdate: Array<{ id: string; resource: NormalizedCloudResource }>;
  toMarkDeletedIds: string[];
  summary: {
    discovered: number;
    created: number;
    updated: number;
    unchanged: number;
    markedDeleted: number;
  };
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

export function reconcileInventory(
  existing: ExistingInventoryRecord[],
  discovered: NormalizedCloudResource[],
  options?: ReconcileInventoryOptions,
): ReconciliationResult {
  const existingByExternalId = new Map<string, ExistingInventoryRecord>();
  for (const row of existing) {
    existingByExternalId.set(row.externalId, row);
  }

  const seenExternalIds = new Set<string>();
  const toCreate: NormalizedCloudResource[] = [];
  const toUpdate: Array<{ id: string; resource: NormalizedCloudResource }> = [];
  let unchanged = 0;

  for (const item of discovered) {
    if (seenExternalIds.has(item.externalId)) {
      continue;
    }
    seenExternalIds.add(item.externalId);

    const normalized: NormalizedCloudResource = {
      ...item,
      metadata: sanitizeMetadata(item.metadata),
    };

    const current = existingByExternalId.get(normalized.externalId);
    if (!current) {
      toCreate.push(normalized);
      continue;
    }

    const changed =
      current.deletedAt !== null ||
      current.kind !== normalized.kind ||
      current.name !== normalized.name ||
      current.region !== normalized.region ||
      current.status !== normalized.status ||
      (normalized.providerResourceType ?? null) !== (current.providerResourceType ?? null) ||
      (normalized.parentExternalId ?? null) !== (current.parentExternalId ?? null) ||
      (normalized.scopeKey ?? null) !== (current.scopeKey ?? null) ||
      stableJson(current.tags) !== stableJson(normalized.tags) ||
      stableJson(current.metadata) !== stableJson(normalized.metadata);

    if (changed) {
      toUpdate.push({ id: current.id, resource: normalized });
    } else {
      unchanged += 1;
    }
  }

  const toMarkDeletedIds: string[] = [];
  for (const row of existing) {
    if (row.deletedAt === null && !seenExternalIds.has(row.externalId)) {
      if (
        !options?.completedScopes ||
        (row.scopeKey && options.completedScopes.has(row.scopeKey))
      ) {
        toMarkDeletedIds.push(row.id);
      }
    }
  }

  return {
    toCreate,
    toUpdate,
    toMarkDeletedIds,
    summary: {
      discovered: seenExternalIds.size,
      created: toCreate.length,
      updated: toUpdate.length,
      unchanged,
      markedDeleted: toMarkDeletedIds.length,
    },
  };
}
