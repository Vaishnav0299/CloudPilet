import {
  and,
  auditLogs,
  cloudAccounts,
  cloudResources,
  count,
  desc,
  eq,
  isNull,
  syncRuns,
  user,
} from '@cloudpilot/db';
import {
  AppError,
  cloudResourceKindSchema,
  cloudResourceStatusSchema,
  decodeOffsetCursor,
  encodeOffsetCursor,
  paginationQuerySchema,
  providerIdSchema,
  sanitizeMetadata,
  type AuditLogDto,
  type CloudResourceDto,
  type SyncRunDto,
} from '@cloudpilot/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';
import { isAccountStale } from './cloud-accounts.js';

const resourcesQuerySchema = paginationQuerySchema.extend({
  providerId: providerIdSchema.optional(),
  cloudAccountId: z.string().min(1).optional(),
  kind: cloudResourceKindSchema.optional(),
  providerResourceType: z.string().trim().min(1).max(64).optional(),
  status: cloudResourceStatusSchema.optional(),
  region: z.string().min(1).max(64).optional(),
  search: z.string().trim().max(120).optional(),
  includeDeleted: z.enum(['true', 'false']).optional(),
});

export function createInventoryRouter(deps: AppDeps): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(deps));

  router.get(
    '/:workspaceId/resources',
    requireWorkspacePermission(deps, 'resource:read'),
    zValidator('query', resourcesQuerySchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: 'Invalid resource filter query parameters',
        });
      }
    }),
    async (c) => {
      const ws = c.get('workspace');
      const query = c.req.valid('query');
      const offset = decodeOffsetCursor(query.cursor);

      const conditions = [eq(cloudResources.workspaceId, ws.workspaceId)];
      if (query.providerId) {
        conditions.push(eq(cloudResources.providerId, query.providerId));
      }
      if (query.cloudAccountId) {
        conditions.push(eq(cloudResources.cloudAccountId, query.cloudAccountId));
      }
      if (query.kind) {
        conditions.push(eq(cloudResources.kind, query.kind));
      }
      if (query.providerResourceType) {
        conditions.push(eq(cloudResources.providerResourceType, query.providerResourceType));
      }
      if (query.status) {
        conditions.push(eq(cloudResources.status, query.status));
      }
      if (query.region) {
        conditions.push(eq(cloudResources.region, query.region));
      }
      if (query.includeDeleted !== 'true') {
        conditions.push(isNull(cloudResources.deletedAt));
      }

      const whereClause = and(...conditions);

      const rows = await deps.db
        .select({
          resource: cloudResources,
          accountDisplayName: cloudAccounts.displayName,
          accountLastSyncedAt: cloudAccounts.lastSyncedAt,
          accountLastSyncStatus: cloudAccounts.lastSyncStatus,
          accountScopeStatuses: cloudAccounts.scopeStatuses,
        })
        .from(cloudResources)
        .innerJoin(cloudAccounts, eq(cloudResources.cloudAccountId, cloudAccounts.id))
        .where(whereClause)
        .orderBy(desc(cloudResources.lastSeenAt), desc(cloudResources.id));

      const filtered = query.search
        ? rows.filter((r) => {
            const term = query.search!.toLowerCase();
            return (
              r.resource.name.toLowerCase().includes(term) ||
              r.resource.externalId.toLowerCase().includes(term) ||
              r.resource.region.toLowerCase().includes(term) ||
              (r.resource.providerResourceType?.toLowerCase().includes(term) ?? false)
            );
          })
        : rows;

      const totalCount = filtered.length;
      const sliced = filtered.slice(offset, offset + query.limit);
      const nextOffset = offset + sliced.length;
      const nextCursor = nextOffset < totalCount ? encodeOffsetCursor(nextOffset) : null;

      const items: CloudResourceDto[] = sliced.map((row) => {
        const scopeStale = Boolean(
          row.resource.scopeKey &&
            row.accountScopeStatuses?.some(
              (s) => s.scopeKey === row.resource.scopeKey && s.stale,
            ),
        );
        return {
          id: row.resource.id,
          workspaceId: row.resource.workspaceId,
          cloudAccountId: row.resource.cloudAccountId,
          cloudAccountName: row.accountDisplayName,
          providerId: row.resource.providerId,
          externalId: row.resource.externalId,
          kind: row.resource.kind,
          name: row.resource.name,
          region: row.resource.region,
          status: row.resource.status,
          tags: row.resource.tags,
          metadata: sanitizeMetadata(row.resource.metadata),
          providerResourceType: row.resource.providerResourceType ?? null,
          parentExternalId: row.resource.parentExternalId ?? null,
          scopeKey: row.resource.scopeKey ?? null,
          firstSeenAt: row.resource.firstSeenAt.toISOString(),
          lastSeenAt: row.resource.lastSeenAt.toISOString(),
          deletedAt: row.resource.deletedAt ? row.resource.deletedAt.toISOString() : null,
          isStale:
            scopeStale ||
            isAccountStale(
              {
                lastSyncedAt: row.accountLastSyncedAt,
                lastSyncStatus: row.accountLastSyncStatus,
              },
              deps.config.SYNC_STALE_AFTER_MINUTES,
            ),
        };
      });

      return c.json({
        items,
        nextCursor,
        totalCount,
      });
    },
  );

  router.get(
    '/:workspaceId/sync-runs',
    requireWorkspacePermission(deps, 'sync_run:read'),
    zValidator('query', paginationQuerySchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: 'Invalid pagination query parameters',
        });
      }
    }),
    async (c) => {
      const ws = c.get('workspace');
      const query = c.req.valid('query');
      const offset = decodeOffsetCursor(query.cursor);

      const [totalRow] = await deps.db
        .select({ total: count() })
        .from(syncRuns)
        .where(eq(syncRuns.workspaceId, ws.workspaceId));

      const rows = await deps.db
        .select({
          run: syncRuns,
          accountDisplayName: cloudAccounts.displayName,
          accountProviderId: cloudAccounts.providerId,
        })
        .from(syncRuns)
        .innerJoin(cloudAccounts, eq(syncRuns.cloudAccountId, cloudAccounts.id))
        .where(eq(syncRuns.workspaceId, ws.workspaceId))
        .orderBy(desc(syncRuns.createdAt), desc(syncRuns.id))
        .limit(query.limit)
        .offset(offset);

      const totalCount = totalRow?.total ?? 0;
      const nextOffset = offset + rows.length;
      const nextCursor = nextOffset < totalCount ? encodeOffsetCursor(nextOffset) : null;

      const items: SyncRunDto[] = rows.map((row) => ({
        id: row.run.id,
        workspaceId: row.run.workspaceId,
        cloudAccountId: row.run.cloudAccountId,
        cloudAccountName: row.accountDisplayName,
        providerId: row.accountProviderId,
        jobId: row.run.jobId,
        trigger: row.run.trigger,
        status: row.run.status,
        discoveredCount: row.run.discoveredCount,
        createdCount: row.run.createdCount,
        updatedCount: row.run.updatedCount,
        deletedCount: row.run.deletedCount,
        errorCode: row.run.errorCode,
        errorMessage: row.run.errorMessage,
        correlationId: row.run.correlationId,
        credentialVersion: row.run.credentialVersion,
        serviceResults: row.run.serviceResults ?? [],
        startedAt: row.run.startedAt ? row.run.startedAt.toISOString() : null,
        finishedAt: row.run.finishedAt ? row.run.finishedAt.toISOString() : null,
        createdAt: row.run.createdAt.toISOString(),
      }));

      return c.json({
        items,
        nextCursor,
        totalCount,
      });
    },
  );

  router.get(
    '/:workspaceId/audit-logs',
    requireWorkspacePermission(deps, 'audit_log:read'),
    zValidator('query', paginationQuerySchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: 'Invalid pagination query parameters',
        });
      }
    }),
    async (c) => {
      const ws = c.get('workspace');
      const query = c.req.valid('query');
      const offset = decodeOffsetCursor(query.cursor);

      const [totalRow] = await deps.db
        .select({ total: count() })
        .from(auditLogs)
        .where(eq(auditLogs.workspaceId, ws.workspaceId));

      const rows = await deps.db
        .select({
          log: auditLogs,
          actorEmail: user.email,
        })
        .from(auditLogs)
        .leftJoin(user, eq(auditLogs.actorUserId, user.id))
        .where(eq(auditLogs.workspaceId, ws.workspaceId))
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(query.limit)
        .offset(offset);

      const totalCount = totalRow?.total ?? 0;
      const nextOffset = offset + rows.length;
      const nextCursor = nextOffset < totalCount ? encodeOffsetCursor(nextOffset) : null;

      const items: AuditLogDto[] = rows.map((row) => ({
        id: row.log.id,
        workspaceId: row.log.workspaceId,
        actorUserId: row.log.actorUserId,
        actorEmail: row.actorEmail ?? null,
        actorRole: row.log.actorRole,
        action: row.log.action,
        targetType: row.log.targetType,
        targetId: row.log.targetId,
        outcome: row.log.outcome,
        metadata: sanitizeMetadata(row.log.metadata),
        createdAt: row.log.createdAt.toISOString(),
      }));

      return c.json({
        items,
        nextCursor,
        totalCount,
      });
    },
  );

  return router;
}
