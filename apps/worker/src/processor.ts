import { randomUUID } from 'node:crypto';
import {
  and,
  auditLogs,
  cloudAccounts,
  cloudResources,
  eq,
  gt,
  inArray,
  ne,
  syncRuns,
  resourceSnapshots, resourceOperations,
  type Database,
} from '@cloudpilot/db';
import {
  ProviderError,
  ProviderRegistry,
  reconcileInventory,
  withRateLimitRetry,
  type NormalizedCloudResource,
  type ScopeDiscoveryOutcome,
} from '@cloudpilot/provider-core';
import { assertAccountSecretRef, type SecretStore } from '@cloudpilot/secrets';
import {
  cloudSyncJobPayloadSchema,
  redactString,
  sanitizeMetadata,
  type CloudAccountStatus,
  type CloudSyncJobPayload,
  type ServiceScopeSummary,
} from '@cloudpilot/shared';
import { UnrecoverableError } from 'bullmq';

export const CLOUD_SYNC_QUEUE_NAME = 'cloud-sync';
export const syncJobPayloadSchema = cloudSyncJobPayloadSchema;
export type { CloudSyncJobPayload };

export interface WorkerDeps {
  db: Database;
  secretStore: SecretStore;
  registry: ProviderRegistry;
  maxPages?: number;
  redelivered?: boolean;
  retriesRemaining?: boolean;
}

function mapFailureToAccountStatus(err: unknown): {
  status: CloudAccountStatus;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
} {
  if (err instanceof ProviderError) {
    if (err.code === 'AUTH_FAILED') {
      return {
        status: 'disconnected',
        errorCode: 'PROVIDER_AUTH_FAILED',
        errorMessage: redactString(err.message),
        retryable: false,
      };
    }
    if (err.code === 'PERMISSION_DENIED') {
      return {
        status: 'permission_denied',
        errorCode: 'PROVIDER_PERMISSION_DENIED',
        errorMessage: redactString(err.message),
        retryable: false,
      };
    }
    return {
      status: 'error',
      errorCode: `PROVIDER_${err.code}`,
      errorMessage: redactString(err.message),
      retryable: err.retryable,
    };
  }

  return {
    status: 'error',
    errorCode: 'SYNC_FAILED',
    errorMessage: 'Synchronization failed while accessing a dependency',
    retryable: false,
  };
}

function mergeScopeSummaries(
  outcomes: ScopeDiscoveryOutcome[],
  previousScopes: readonly ServiceScopeSummary[],
  existingRows: Array<{ scopeKey: string | null; deletedAt: Date | null }>,
  finishedAtIso: string,
): ServiceScopeSummary[] {
  const previousMap = new Map(previousScopes.map((s) => [s.scopeKey, s]));
  const existingCounts = new Map<string, number>();
  for (const row of existingRows) {
    if (row.deletedAt === null && row.scopeKey) {
      existingCounts.set(row.scopeKey, (existingCounts.get(row.scopeKey) ?? 0) + 1);
    }
  }

  return outcomes.map((outcome) => {
    const prev = previousMap.get(outcome.scopeKey);
    if (outcome.status === 'authorized') {
      return {
        scopeKey: outcome.scopeKey,
        displayName: outcome.displayName,
        status: 'authorized',
        resourceCount:
          outcome.scopeKey === 'account' ? 1 : outcome.resources.length,
        lastCheckedAt: outcome.checkedAt,
        lastSyncedAt: finishedAtIso,
        errorCode: null,
        errorMessage: null,
        stale: false,
      };
    }

    const preservedCount = existingCounts.get(outcome.scopeKey) ?? prev?.resourceCount ?? 0;
    const isFailure =
      outcome.status === 'permission_denied' || outcome.status === 'temporarily_unavailable';

    return {
      scopeKey: outcome.scopeKey,
      displayName: outcome.displayName,
      status: outcome.status,
      resourceCount: preservedCount,
      lastCheckedAt: outcome.checkedAt,
      lastSyncedAt: prev?.lastSyncedAt ?? null,
      errorCode: outcome.errorCode ?? null,
      errorMessage: outcome.errorMessage ? redactString(outcome.errorMessage) : null,
      stale: isFailure || Boolean(prev?.lastSyncedAt) || preservedCount > 0,
    };
  });
}

export async function processSyncJob(
  rawPayload: unknown,
  deps: WorkerDeps,
): Promise<{
  discovered: number;
  created: number;
  updated: number;
  unchanged: number;
  markedDeleted: number;
}> {
  const parsed = syncJobPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new UnrecoverableError('Malformed cloud-sync job payload');
  }

  const payload = parsed.data;
  const maxPages = deps.maxPages ?? 100;

  const startedAt = new Date();
  const accountFilter = and(
    eq(cloudAccounts.id, payload.cloudAccountId),
    eq(cloudAccounts.workspaceId, payload.workspaceId),
  );
  const runFilter = and(
    eq(syncRuns.id, payload.syncRunId),
    eq(syncRuns.workspaceId, payload.workspaceId),
    eq(syncRuns.cloudAccountId, payload.cloudAccountId),
  );

  const account = await deps.db.transaction(async (tx) => {
    // All claims, rotations and commits take the account lock first.
    const [current] = await tx.select().from(cloudAccounts).where(accountFilter).for('update');
    const [run] = await tx.select().from(syncRuns).where(runFilter);
    if (!current || !run) throw new UnrecoverableError('Sync run does not belong to this account');
    if (run.status === 'succeeded') return null;
    if (run.status === 'failed') throw new UnrecoverableError('Sync run already cancelled or failed');
    if (payload.credentialVersion !== undefined && run.credentialVersion !== payload.credentialVersion) {
      throw new UnrecoverableError('Sync run credential version does not match payload');
    }
    if (run.status === 'running' && !deps.redelivered) {
      throw new UnrecoverableError('Sync run already active');
    }

    const fail = async (errorCode: string, errorMessage: string) => {
      await tx.update(syncRuns).set({ status: 'failed', errorCode, errorMessage, finishedAt: startedAt })
        .where(runFilter);
      return errorMessage;
    };
    if (run.credentialVersion !== current.credentialVersion) {
      return fail('SUPERSEDED_BY_ROTATION', 'Sync job superseded by credential rotation');
    }
    const [active] = await tx.select({ id: syncRuns.id }).from(syncRuns).where(and(
      eq(syncRuns.cloudAccountId, current.id),
      eq(syncRuns.status, 'running'),
      ne(syncRuns.id, run.id),
    )).limit(1);
    if (active) return fail('CONCURRENT_SYNC_ACTIVE', 'Concurrent sync already active for account');
    const [newer] = await tx.select({ id: syncRuns.id }).from(syncRuns).where(and(
      eq(syncRuns.cloudAccountId, current.id),
      gt(syncRuns.createdAt, run.createdAt),
      eq(syncRuns.status, 'succeeded'),
    )).limit(1);
    if (newer) return fail('SUPERSEDED', 'A newer synchronization has already completed');

    await tx.update(syncRuns).set({ status: 'running', startedAt }).where(runFilter);
    await tx.update(cloudAccounts).set({ status: 'syncing', updatedAt: startedAt }).where(accountFilter);
    return current;
  });

  if (typeof account === 'string') throw new UnrecoverableError(account);
  if (!account) return { discovered: 0, created: 0, updated: 0, unchanged: 0, markedDeleted: 0 };

  const ownsClaim = and(runFilter, eq(syncRuns.status, 'running'), eq(syncRuns.startedAt, startedAt));
  try {
    const adapter = deps.registry.get(account.providerId);
    assertAccountSecretRef(account);
    if (adapter.requiresSecureSecretStore && !(await deps.secretStore.getRealProviderReadiness()).ready) {
      throw new Error('Hardened secret storage is required');
    }
    const credentials = await deps.secretStore.getSecret(account.secretRef);
    if (account.providerId === 'cloudflare' &&
        String(credentials.accountId).trim().toLowerCase() !== account.externalAccountId) {
      throw new Error('Cloudflare credential does not match account');
    }

    let discovered: NormalizedCloudResource[] = [];
    let scopedOutcomes: ScopeDiscoveryOutcome[] | null = null;
    let updatedCapabilities = account.capabilities;
    let updatedAccountMetadata = account.metadata;

    if (adapter.discoverScopedResources) {
      const scoped = await adapter.discoverScopedResources(credentials, {});
      scopedOutcomes = scoped.scopes;
      discovered = scoped.scopes.filter((s) => s.status === 'authorized').flatMap((s) => s.resources);
      if (scoped.capabilities) {
        updatedCapabilities = scoped.capabilities;
      }
      if (scoped.accountMetadata) {
        updatedAccountMetadata = sanitizeMetadata({
          ...account.metadata,
          ...scoped.accountMetadata,
        });
      }
    } else {
      let cursor: string | undefined;
      let pageCount = 0;
      do {
        pageCount += 1;
        if (pageCount > maxPages) {
          throw new ProviderError({
            code: 'UNKNOWN',
            providerId: account.providerId,
            message: `Provider pagination exceeded safety limit (${maxPages} pages)`,
            retryable: false,
          });
        }

        const page = await withRateLimitRetry((attempt) =>
          adapter.discoverResources(credentials, { cursor, limit: 50, attempt }),
        );
        discovered.push(...page.resources);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    }

    const finishedAt = new Date();
    const finishedAtIso = finishedAt.toISOString();

    const summary = await deps.db.transaction(async (tx) => {
      const [latest] = await tx.select().from(cloudAccounts).where(accountFilter).for('update');
      const [claim] = await tx.select({ id: syncRuns.id }).from(syncRuns).where(ownsClaim);
      if (!claim || latest?.credentialVersion !== account.credentialVersion) {
        throw new UnrecoverableError('Sync was superseded before commit');
      }

      const existing = await tx
        .select()
        .from(cloudResources)
        .where(and(eq(cloudResources.cloudAccountId, account.id), eq(cloudResources.workspaceId, account.workspaceId)));

      // The mock provider's durable receipts survive independent discovery processes.
      if (account.providerId === 'mock') {
        const effects = await tx.select({ resourceId: resourceSnapshots.resourceId })
          .from(resourceSnapshots).innerJoin(resourceOperations, eq(resourceSnapshots.operationId, resourceOperations.id))
          .where(and(eq(resourceSnapshots.workspaceId, account.workspaceId),
            eq(resourceSnapshots.accountId, account.id), eq(resourceOperations.status, 'succeeded')));
        const managedIds = new Set(effects.map(effect => effect.resourceId));
        const state = new Map(existing.filter(row => managedIds.has(row.id)).map(row => [row.externalId, row]));
        discovered = discovered.map(item => {
          const managed = state.get(item.externalId);
          return managed ? { ...item, status: managed.status, metadata: managed.metadata } : item;
        });
      }

      const completedScopes = scopedOutcomes
        ? new Set(
            scopedOutcomes.filter((s) => s.status === 'authorized').map((s) => s.scopeKey),
          )
        : undefined;

      const reconciliation = reconcileInventory(
        existing.map((row) => ({
          id: row.id,
          externalId: row.externalId,
          kind: row.kind,
          name: row.name,
          region: row.region,
          status: row.status,
          tags: row.tags,
          metadata: row.metadata,
          deletedAt: row.deletedAt,
          providerResourceType: row.providerResourceType,
          parentExternalId: row.parentExternalId,
          scopeKey: row.scopeKey,
        })),
        discovered,
        completedScopes ? { completedScopes } : undefined,
      );

      if (reconciliation.toCreate.length > 0) {
        // Bound parameters stay under PostgreSQL's per-statement limit on large DNS inventories.
        for (let offset = 0; offset < reconciliation.toCreate.length; offset += 1000) {
          const batch = reconciliation.toCreate.slice(offset, offset + 1000);
          await tx.insert(cloudResources).values(
            batch.map((item) => ({
              id: randomUUID(),
              workspaceId: account.workspaceId,
              cloudAccountId: account.id,
              providerId: account.providerId,
              externalId: item.externalId,
              kind: item.kind,
              providerResourceType: item.providerResourceType ?? null,
              parentExternalId: item.parentExternalId ?? null,
              scopeKey: item.scopeKey ?? null,
              name: item.name,
              region: item.region,
              status: item.status,
              tags: item.tags,
              metadata: sanitizeMetadata(item.metadata),
              firstSeenAt: finishedAt,
              lastSeenAt: finishedAt,
              updatedAt: finishedAt,
            })),
          );
        }
      }

      for (const item of reconciliation.toUpdate) {
        await tx
          .update(cloudResources)
          .set({
            kind: item.resource.kind,
            providerResourceType: item.resource.providerResourceType ?? null,
            parentExternalId: item.resource.parentExternalId ?? null,
            scopeKey: item.resource.scopeKey ?? null,
            name: item.resource.name,
            region: item.resource.region,
            status: item.resource.status,
            tags: item.resource.tags,
            metadata: sanitizeMetadata(item.resource.metadata),
            lastSeenAt: finishedAt,
            deletedAt: null,
            updatedAt: finishedAt,
          })
          .where(eq(cloudResources.id, item.id));
      }

      const updatedIds = new Set(reconciliation.toUpdate.map((u) => u.id));
      const deletedSet = new Set(reconciliation.toMarkDeletedIds);
      const unchangedIds = existing
        .filter((row) => {
          if (row.deletedAt !== null || updatedIds.has(row.id) || deletedSet.has(row.id)) {
            return false;
          }
          // Only bump lastSeenAt for resources whose scope completed authorized discovery.
          if (completedScopes && (!row.scopeKey || !completedScopes.has(row.scopeKey))) {
            return false;
          }
          return true;
        })
        .map((row) => row.id);

      for (let i = 0; i < unchangedIds.length; i += 5000) {
        await tx
          .update(cloudResources)
          .set({ lastSeenAt: finishedAt })
          .where(inArray(cloudResources.id, unchangedIds.slice(i, i + 5000)));
      }

      for (let i = 0; i < reconciliation.toMarkDeletedIds.length; i += 5000) {
        await tx
          .update(cloudResources)
          .set({
            status: 'deleted_upstream',
            deletedAt: finishedAt,
            updatedAt: finishedAt,
          })
          .where(inArray(cloudResources.id, reconciliation.toMarkDeletedIds.slice(i, i + 5000)));
      }

      const mergedScopes = scopedOutcomes
        ? mergeScopeSummaries(scopedOutcomes, account.scopeStatuses ?? [], existing, finishedAtIso)
        : [];

      const serviceScopes = mergedScopes.filter((s) => s.scopeKey !== 'account');
      const authorizedCount = serviceScopes.filter((s) => s.status === 'authorized').length;
      const failedScopes = serviceScopes.filter(
        (s) => s.status === 'permission_denied' || s.status === 'temporarily_unavailable',
      );
      const deniedScopes = failedScopes.filter((s) => s.status === 'permission_denied');

      let nextAccountStatus: CloudAccountStatus = 'connected';
      let nextSyncStatus: 'succeeded' | 'failed' = 'succeeded';
      let nextErrorCode: string | null = null;
      let nextErrorMessage: string | null = null;

      if (serviceScopes.length > 0 && authorizedCount === 0 && failedScopes.length > 0) {
        nextAccountStatus = deniedScopes.length === failedScopes.length ? 'permission_denied' : 'error';
        nextSyncStatus = 'failed';
        nextErrorCode = deniedScopes.length > 0 ? 'SCOPE_PERMISSION_DENIED' : 'SCOPE_UNAVAILABLE';
        nextErrorMessage = failedScopes
          .map((s) => `${s.displayName}: ${s.status}`)
          .join('; ');
      } else if (failedScopes.length > 0) {
        nextAccountStatus = 'connected';
        nextSyncStatus = 'succeeded';
        nextErrorCode = 'PARTIAL_SYNC';
        nextErrorMessage = `Partial sync: unavailable/denied scopes (${failedScopes.map((s) => s.displayName).join(', ')})`;
      }

      await tx
        .update(cloudAccounts)
        .set({
          status: nextAccountStatus,
          capabilities: updatedCapabilities,
          metadata: updatedAccountMetadata,
          scopeStatuses: mergedScopes,
          lastSyncedAt: nextSyncStatus === 'succeeded' ? finishedAt : account.lastSyncedAt,
          lastSyncStatus: nextSyncStatus,
          lastErrorCode: nextErrorCode,
          lastErrorMessage: nextErrorMessage,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(cloudAccounts.id, account.id),
            eq(cloudAccounts.credentialVersion, account.credentialVersion),
          ),
        );

      await tx
        .update(syncRuns)
        .set({
          status: nextSyncStatus,
          discoveredCount: reconciliation.summary.discovered,
          createdCount: reconciliation.summary.created,
          updatedCount: reconciliation.summary.updated,
          deletedCount: reconciliation.summary.markedDeleted,
          errorCode: nextErrorCode,
          errorMessage: nextErrorMessage,
          serviceResults: mergedScopes,
          finishedAt,
        })
        .where(eq(syncRuns.id, payload.syncRunId));

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        workspaceId: account.workspaceId,
        actorUserId: null,
        actorRole: 'worker',
        action:
          nextSyncStatus === 'failed' ? 'cloud_account.sync_failed' :
          nextErrorCode === 'PARTIAL_SYNC'
            ? 'cloud_account.sync_partial'
            : 'cloud_account.sync_succeeded',
        targetType: 'cloud_account',
        targetId: account.id,
        outcome: nextSyncStatus === 'succeeded' ? 'success' : 'failure',
        metadata: sanitizeMetadata({
          syncRunId: payload.syncRunId,
          correlationId: payload.correlationId,
          ...reconciliation.summary,
          ...(nextErrorCode ? { errorCode: nextErrorCode } : {}),
        }),
      });

      return reconciliation.summary;
    });

    return summary;
  } catch (err) {
    if (err instanceof UnrecoverableError) {
      throw err;
    }

    const mapped = mapFailureToAccountStatus(err);
    const finishedAt = new Date();

    await deps.db.transaction(async (tx) => {
      const [latest] = await tx.select().from(cloudAccounts).where(accountFilter).for('update');
      const [claim] = await tx.select({ id: syncRuns.id }).from(syncRuns).where(ownsClaim);
      if (!claim || latest?.credentialVersion !== account.credentialVersion) return;
      if (mapped.retryable && deps.retriesRemaining) {
        await tx.update(syncRuns).set({ status: 'queued', startedAt: null }).where(ownsClaim);
        return;
      }
      await tx
        .update(cloudAccounts)
        .set({
          status: mapped.status,
          lastSyncStatus: 'failed',
          lastErrorCode: mapped.errorCode,
          lastErrorMessage: mapped.errorMessage,
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(cloudAccounts.id, account.id),
            eq(cloudAccounts.credentialVersion, account.credentialVersion),
          ),
        );

      await tx
        .update(syncRuns)
        .set({
          status: 'failed',
          errorCode: mapped.errorCode,
          errorMessage: mapped.errorMessage,
          finishedAt,
        })
        .where(eq(syncRuns.id, payload.syncRunId));

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        workspaceId: account.workspaceId,
        actorUserId: null,
        actorRole: 'worker',
        action: 'cloud_account.sync_failed',
        targetType: 'cloud_account',
        targetId: account.id,
        outcome: 'failure',
        metadata: sanitizeMetadata({
          syncRunId: payload.syncRunId,
          correlationId: payload.correlationId,
          errorCode: mapped.errorCode,
          errorMessage: mapped.errorMessage,
        }),
      });
    });

    if (!mapped.retryable) {
      throw new UnrecoverableError(mapped.errorMessage);
    }
    throw err;
  }
}
