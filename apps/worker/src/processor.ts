import { randomUUID } from 'node:crypto';
import {
  and,
  auditLogs,
  cloudAccounts,
  cloudResources,
  eq,
  inArray,
  ne,
  syncRuns,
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
import type { SecretStore } from '@cloudpilot/secrets';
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
}

const ACTIVE_LOCK_WINDOW_MS = 10 * 60_000;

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
    errorMessage: redactString(
      err instanceof Error ? err.message : 'Unexpected synchronization failure',
    ),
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
      stale: isFailure || Boolean(prev?.lastSyncedAt && outcome.status !== 'unsupported'),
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

  const [accountRows, runRows] = await Promise.all([
    deps.db
      .select()
      .from(cloudAccounts)
      .where(
        and(
          eq(cloudAccounts.id, payload.cloudAccountId),
          eq(cloudAccounts.workspaceId, payload.workspaceId),
        ),
      )
      .limit(1),
    deps.db.select().from(syncRuns).where(eq(syncRuns.id, payload.syncRunId)).limit(1),
  ]);

  const account = accountRows[0];
  const syncRun = runRows[0];

  if (!account) {
    if (syncRun && syncRun.status !== 'failed') {
      await deps.db
        .update(syncRuns)
        .set({
          status: 'failed',
          errorCode: 'ACCOUNT_NOT_FOUND',
          errorMessage: 'Cloud account no longer exists in workspace',
          finishedAt: new Date(),
        })
        .where(eq(syncRuns.id, payload.syncRunId));
    }
    throw new UnrecoverableError('Cloud account not found');
  }

  if (syncRun && syncRun.status === 'failed') {
    throw new UnrecoverableError('Sync run was already superseded or cancelled');
  }

  if (
    payload.credentialVersion !== undefined &&
    payload.credentialVersion !== account.credentialVersion
  ) {
    await deps.db
      .update(syncRuns)
      .set({
        status: 'failed',
        errorCode: 'SUPERSEDED_BY_ROTATION',
        errorMessage: 'Sync job superseded by credential rotation or reconnect',
        finishedAt: new Date(),
      })
      .where(eq(syncRuns.id, payload.syncRunId));
    throw new UnrecoverableError('Sync job superseded by credential rotation');
  }

  const startedAt = new Date();
  const staleLockCutoff = new Date(startedAt.getTime() - ACTIVE_LOCK_WINDOW_MS);

  const claimOutcome = await deps.db.transaction(async (tx) => {
    const activeOtherRuns = await tx
      .select({ id: syncRuns.id, startedAt: syncRuns.startedAt })
      .from(syncRuns)
      .where(
        and(
          eq(syncRuns.cloudAccountId, account.id),
          eq(syncRuns.status, 'running'),
          ne(syncRuns.id, payload.syncRunId),
        ),
      )
      .limit(1);

    const active = activeOtherRuns[0];
    if (active && (!active.startedAt || active.startedAt > staleLockCutoff)) {
      await tx
        .update(syncRuns)
        .set({
          status: 'failed',
          errorCode: 'CONCURRENT_SYNC_ACTIVE',
          errorMessage: 'Skipped because another synchronization is actively running for this account',
          finishedAt: startedAt,
        })
        .where(eq(syncRuns.id, payload.syncRunId));
      return 'conflict' as const;
    }

    await tx
      .update(syncRuns)
      .set({ status: 'running', startedAt })
      .where(eq(syncRuns.id, payload.syncRunId));

    await tx
      .update(cloudAccounts)
      .set({ status: 'syncing', updatedAt: startedAt })
      .where(
        and(
          eq(cloudAccounts.id, account.id),
          eq(cloudAccounts.credentialVersion, account.credentialVersion),
        ),
      );

    return 'claimed' as const;
  });

  if (claimOutcome === 'conflict') {
    throw new UnrecoverableError('Concurrent sync already active for account');
  }

  try {
    const adapter = deps.registry.get(account.providerId);
    const credentials = await deps.secretStore.getSecret(account.secretRef);

    let discovered: NormalizedCloudResource[] = [];
    let scopedOutcomes: ScopeDiscoveryOutcome[] | null = null;
    let updatedCapabilities = account.capabilities;
    let updatedAccountMetadata = account.metadata;

    if (adapter.discoverScopedResources) {
      const scoped = await adapter.discoverScopedResources(credentials, {});
      scopedOutcomes = scoped.scopes;
      discovered = scoped.scopes.flatMap((s) => s.resources);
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
      const latestAccountRows = await tx
        .select()
        .from(cloudAccounts)
        .where(eq(cloudAccounts.id, account.id))
        .limit(1);
      const latestAccount = latestAccountRows[0];

      if (!latestAccount) {
        throw new UnrecoverableError('Cloud account was disconnected during sync');
      }
      if (latestAccount.credentialVersion !== account.credentialVersion) {
        await tx
          .update(syncRuns)
          .set({
            status: 'failed',
            errorCode: 'SUPERSEDED_BY_ROTATION',
            errorMessage: 'Sync result discarded because credentials were rotated mid-sync',
            finishedAt,
          })
          .where(eq(syncRuns.id, payload.syncRunId));
        throw new UnrecoverableError('Credentials rotated mid-sync; discarding stale result');
      }

      const existing = await tx
        .select()
        .from(cloudResources)
        .where(eq(cloudResources.cloudAccountId, account.id));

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
        await tx.insert(cloudResources).values(
          reconciliation.toCreate.map((item) => ({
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

      if (unchangedIds.length > 0) {
        await tx
          .update(cloudResources)
          .set({ lastSeenAt: finishedAt })
          .where(inArray(cloudResources.id, unchangedIds));
      }

      if (reconciliation.toMarkDeletedIds.length > 0) {
        await tx
          .update(cloudResources)
          .set({
            status: 'deleted_upstream',
            deletedAt: finishedAt,
            updatedAt: finishedAt,
          })
          .where(inArray(cloudResources.id, reconciliation.toMarkDeletedIds));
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
          lastSyncedAt: finishedAt,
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
      // Guard against stale failed job overwriting newly rotated credentials.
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
