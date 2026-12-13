import {
  and,
  asc,
  sql,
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
  type InventoryGroup,
  type SyncRunDto,
} from '@cloudpilot/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';
import { isAccountStale } from './cloud-accounts.js';

const resourcesQuerySchema = paginationQuerySchema.extend({
  area: z.enum(['compute','storage','databases','networking','dns','applications']).optional(),
  providerId: providerIdSchema.optional(),
  cloudAccountId: z.string().min(1).optional(),
  kind: cloudResourceKindSchema.optional(),
  providerResourceType: z.string().trim().min(1).max(64).optional(),
  status: cloudResourceStatusSchema.optional(),
  tag: z.string().trim().min(1).max(120).optional(),
  sort: z.enum(['recent', 'oldest', 'name', 'name_desc', 'region', 'status']).default('recent'),
  region: z.string().min(1).max(64).optional(),
  search: z.string().trim().max(120).optional(),
  includeDeleted: z.enum(['true', 'false']).optional(),
});

function cloudflareConsoleLink(resource: typeof cloudResources.$inferSelect, account: string) {
  if (resource.providerId !== 'cloudflare' || !/^[0-9a-f]{32}$/i.test(account)) return null;
  const base = `https://dash.cloudflare.com/${account}`;
  const zone = resource.metadata.zoneName;
  if (typeof zone === 'string' && /^[a-z0-9][a-z0-9.-]+[a-z0-9]$/i.test(zone)) {
    return `${base}/${zone}/dns/records`;
  }
  const id = resource.externalId.split(':').at(-1);
  if (!id || !/^[a-z0-9_-]+$/i.test(id)) return null;
  switch (resource.providerResourceType) {
    case 'cloudflare.worker': return `${base}/workers/services/view/${id}/production`;
    case 'cloudflare.d1_database': return `${base}/workers/d1/databases/${id}`;
    case 'cloudflare.r2_bucket': return `${base}/r2/default/buckets/${id}`;
    default: return null;
  }
}

const joinAccount = and(
  eq(cloudResources.cloudAccountId, cloudAccounts.id),
  eq(cloudResources.workspaceId, cloudAccounts.workspaceId),
  eq(cloudResources.providerId, cloudAccounts.providerId),
);

export function createInventoryRouter(deps: AppDeps): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(deps));

  router.get(
    '/:workspaceId/inventory-summary',
    requireWorkspacePermission(deps, 'resource:read'),
    async (c) => {
      const { workspaceId } = c.get('workspace');
      const { cloudAccountId, providerId, kind, providerResourceType, region, status } = cloudResources;
      const items: InventoryGroup[] = await deps.db
        .select({ cloudAccountId, providerId, kind, resourceType: providerResourceType, region, status, count: count() })
        .from(cloudResources)
        .innerJoin(cloudAccounts, joinAccount)
        .where(and(eq(cloudResources.workspaceId, workspaceId), isNull(cloudResources.deletedAt)))
        .groupBy(cloudAccountId, providerId, kind, providerResourceType, region, status)
        .orderBy(asc(providerId), asc(kind), asc(region), asc(status));
      return c.json({ items });
    },
  );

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
      if (query.area) {
        const { kind, providerResourceType } = cloudResources;
        const areas = {
          compute: eq(kind, 'compute_instance'),
          storage: sql`${kind} in ('object_storage','block_storage')`,
          databases: eq(kind, 'database'),
          networking: sql`${kind} in ('network','firewall','public_ip','load_balancer') and ${providerResourceType} is distinct from 'cloudflare.dns_record'`,
          dns: sql`(${kind} = 'dns_zone' or ${providerResourceType} = 'cloudflare.dns_record')`,
          applications: sql`${kind} in ('serverless_function','application_hosting','message_queue','container','kubernetes')`,
        };
        conditions.push(areas[query.area]);
      }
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

      if (query.search) {
        conditions.push(sql`strpos(lower(concat_ws(' ', ${cloudResources.name},
          ${cloudResources.externalId}, ${cloudResources.region}, ${cloudResources.kind},
          ${cloudResources.providerId}, ${cloudResources.providerResourceType}, ${cloudAccounts.displayName},
          ${cloudResources.tags}::text)), lower(${query.search}::text)) > 0`);
      }
      if (query.tag) {
        conditions.push(sql`exists (select 1 from jsonb_each_text(${cloudResources.tags}) as tag
          where strpos(lower(tag.key || '=' || tag.value), lower(${query.tag}::text)) > 0)`);
      }
      const order = {
        recent: desc(cloudResources.lastSeenAt), oldest: asc(cloudResources.lastSeenAt),
        name: asc(cloudResources.name), name_desc: desc(cloudResources.name),
        region: asc(cloudResources.region), status: asc(cloudResources.status),
      }[query.sort];
      const whereClause = and(...conditions);
      const [total] = await deps.db.select({ value: count() }).from(cloudResources)
        .innerJoin(cloudAccounts, joinAccount).where(whereClause);

      const rows = await deps.db
        .select({
          resource: cloudResources,
          accountDisplayName: cloudAccounts.displayName,
          externalAccountId: cloudAccounts.externalAccountId,
          accountLastSyncedAt: cloudAccounts.lastSyncedAt,
          accountLastSyncStatus: cloudAccounts.lastSyncStatus,
          accountScopeStatuses: cloudAccounts.scopeStatuses,
        })
        .from(cloudResources)
        .innerJoin(cloudAccounts, joinAccount)
        .where(whereClause)
        .orderBy(order, desc(cloudResources.id))
        .limit(query.limit)
        .offset(offset);

      const totalCount = total?.value ?? 0;
      const nextOffset = offset + rows.length;
      const nextCursor = nextOffset < totalCount ? encodeOffsetCursor(nextOffset) : null;

      const items: CloudResourceDto[] = rows.map((row) => {
        const scopeStale = Boolean(
          row.resource.scopeKey &&
            row.accountScopeStatuses?.some(
              (s) => s.scopeKey === row.resource.scopeKey && s.stale,
            ),
        );
        const providerStatus = row.resource.metadata.cfStatus ?? row.resource.metadata.latestStageStatus;
        const metadata = sanitizeMetadata(row.resource.metadata);
        // Earlier Cloudflare syncs retained previews of DNS record values.
        delete metadata.contentPreview;
        delete metadata.latestDeploymentUrl;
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
          metadata,
          providerStatus: typeof providerStatus === 'string' ? providerStatus :
            row.resource.providerId === 'mock' ? row.resource.status : null,
          providerResourceType: row.resource.providerResourceType ?? `${row.resource.providerId}.${row.resource.kind}`,
          capabilities: { inspect: true, readOnly: true },
          lastSyncedAt: row.resource.lastSeenAt.toISOString(),
          consoleUrl: cloudflareConsoleLink(row.resource, row.externalAccountId),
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
        .innerJoin(cloudAccounts, and(eq(syncRuns.cloudAccountId, cloudAccounts.id),
          eq(syncRuns.workspaceId, cloudAccounts.workspaceId)))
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
