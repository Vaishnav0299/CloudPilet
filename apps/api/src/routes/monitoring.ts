import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  acknowledgeInApp,
  alertInstances,
  alertRules,
  and,
  asc,
  cloudAccounts,
  cloudResources,
  count,
  desc,
  eq,
  gt,
  inArray,
  maintenanceWindows,
  managementTransaction,
  monitoringNotifications as notices,
  monitoringRuns as runs,
  monitoringSources,
  monitoringTargets as targets,
  requestCollection,
  targetKey,
  uptimeMonitors,
  uptimeResults,
  type Target,
  type Transaction,
} from '@cloudpilot/db';
import { reject } from '@cloudpilot/provider-core';
import {
  approvedOrigins,
  fixtureOrigin,
  maintenanceInput,
  metrics,
  ruleInput,
  seriesQuery,
  staleSample,
  targetEdit,
  targetInput,
  uptimeInput,
} from '@cloudpilot/shared';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';
import { recordAuditLog } from '../audit.js';
type Ctx = Context<AppEnv>;
const ws = (c: Ctx) => c.get('workspace').workspaceId;
const id = (c: Ctx) => c.req.param('id') ?? '';
const origins = (workspace: string) =>
  approvedOrigins(
    workspace,
    process.env.MONITORING_UPTIME_ORIGINS,
    process.env.TEST_MONITORING === 'true' && !!process.env.CLOUDPILOT_E2E_ID,
  );
async function input<S extends z.ZodTypeAny>(c: Ctx, schema: S): Promise<z.output<S>> {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) return reject('Invalid monitoring parameters', 400);
  return result.data;
}
async function requireTarget(tx: Transaction, c: Ctx, targetId = id(c)) {
  const [t] = await tx
    .select()
    .from(targets)
    .where(targetKey(ws(c), targetId));
  if (!t) return reject('Monitoring target unavailable', 404);
  return t;
}
async function audit(tx: Transaction, c: Ctx, action: string, targetId: string) {
  await recordAuditLog(tx, {
    workspaceId: ws(c),
    actorUserId: c.get('authUser').id,
    actorRole: c.get('workspace').role,
    action: 'monitoring.' + action,
    targetId,
    targetType: 'monitoring',
    outcome: 'success',
  });
}
async function add(tx: Transaction, c: Ctx, data: Omit<typeof targets.$inferInsert, 'id' | 'workspaceId'>) {
  const workspaceId = ws(c);
  const [n] = await tx.select({ total: count() }).from(targets).where(eq(targets.workspaceId, workspaceId));
  if (n!.total >= 100) return reject('This workspace already has 100 monitors');
  const definitions = data.kind === 'mock' ? metrics : { availability: metrics.availability };
  await tx
    .insert(monitoringSources)
    .values({ workspaceId, kind: data.kind, definitions })
    .onConflictDoNothing();
  const [t] = await tx
    .insert(targets)
    .values({ ...data, workspaceId, id: randomUUID() })
    .onConflictDoNothing()
    .returning();
  if (!t) return reject('This resource is already monitored');
  await audit(tx, c, 'created', t.id);
  return { targetId: t.id, runId: await requestCollection(tx, t) };
}
function state(t: Target, now: number) {
  if (!t.enabled) return 'paused';
  if (t.status === 'collected' && staleSample(t.lastSample?.getTime() ?? null, t.interval, now))
    return 'stale';
  return t.status;
}
export function createMonitoringRouter(deps: AppDeps) {
  const router = new Hono<AppEnv>(),
    db = deps.db;
  const read = requireWorkspacePermission(deps, 'monitor:read');
  const manage = requireWorkspacePermission(deps, 'monitor:manage');
  const refresh = requireWorkspacePermission(deps, 'monitor:refresh');
  const write = <T>(c: Ctx, fn: (tx: Transaction) => Promise<T>) => managementTransaction(db, ws(c), fn);
  router.use('*', requireAuth(deps));
  router.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (
      c.req.method !== 'GET' &&
      (!c.req.header('content-type')?.startsWith('application/json') ||
        (origin && !deps.config.webOrigins.includes(origin)))
    )
      return reject('Untrusted request', 403);
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.get('/summary', read, async (c) => {
    const workspaceId = ws(c),
      now = Date.now();
    const resources = await db
      .select({
        id: cloudResources.id,
        name: cloudResources.name,
        accountId: cloudAccounts.id,
        account: cloudAccounts.displayName,
        provider: cloudAccounts.providerId,
        kind: cloudResources.kind,
        status: cloudAccounts.status,
        resourceStatus: cloudResources.status,
      })
      .from(cloudResources)
      .innerJoin(
        cloudAccounts,
        and(
          eq(cloudAccounts.workspaceId, cloudResources.workspaceId),
          eq(cloudAccounts.id, cloudResources.cloudAccountId),
          eq(cloudAccounts.providerId, cloudResources.providerId),
        ),
      )
      .where(eq(cloudResources.workspaceId, workspaceId))
      .orderBy(asc(cloudResources.name))
      .limit(500);
    const rows = await db
      .select({
        target: targets,
        endpoint: uptimeMonitors,
        maintenance: maintenanceWindows,
        account: cloudAccounts.displayName,
        accountStatus: cloudAccounts.status,
        resourceStatus: cloudResources.status,
        externalAccount: cloudAccounts.externalAccountId,
        externalResource: cloudResources.externalId,
        deleted: cloudResources.deletedAt,
      })
      .from(targets)
      .leftJoin(
        cloudAccounts,
        and(eq(cloudAccounts.workspaceId, targets.workspaceId), eq(cloudAccounts.id, targets.accountId)),
      )
      .leftJoin(
        cloudResources,
        and(
          eq(cloudResources.workspaceId, targets.workspaceId),
          eq(cloudResources.cloudAccountId, targets.accountId),
          eq(cloudResources.id, targets.resourceId),
        ),
      )
      .leftJoin(
        uptimeMonitors,
        and(eq(uptimeMonitors.workspaceId, targets.workspaceId), eq(uptimeMonitors.targetId, targets.id)),
      )
      .leftJoin(
        maintenanceWindows,
        and(
          eq(maintenanceWindows.workspaceId, targets.workspaceId),
          eq(maintenanceWindows.targetId, targets.id),
        ),
      )
      .where(eq(targets.workspaceId, workspaceId))
      .orderBy(asc(targets.createdAt))
      .limit(100);
    const latest = await db
      .selectDistinctOn([runs.targetId], {
        targetId: runs.targetId,
        state: runs.state,
        revision: runs.revision,
        sample: runs.sample,
        createdAt: runs.createdAt,
      })
      .from(runs)
      .where(eq(runs.workspaceId, workspaceId))
      .orderBy(runs.targetId, desc(runs.createdAt));
    const items = rows.map(
      ({
        target: t,
        endpoint,
        maintenance,
        account,
        accountStatus,
        resourceStatus,
        externalAccount,
        externalResource,
        deleted,
      }) => {
        const recent = latest.find((x) => x.targetId === t.id);
        const runState = recent?.revision === t.revision ? recent.state : null;
        let status = state(t, now);
        if (status === 'missing' || status === 'collected') {
          if (!runState) status = 'scheduled';
          else if (runState === 'queued' || runState === 'running') status = runState;
        }
        if (t.kind === 'mock') {
          if (accountStatus === 'permission_denied') status = 'denied';
          else if (
            (accountStatus !== 'connected' && accountStatus !== 'syncing') ||
            deleted ||
            resourceStatus === 'deleted_upstream' ||
            t.externalAccount !== externalAccount ||
            t.externalResource !== externalResource
          )
            status = 'disconnected';
        }
        return {
          id: t.id,
          label: t.label,
          kind: t.kind,
          resourceId: t.resourceId,
          accountId: t.accountId,
          account,
          status,
          enabled: t.enabled,
          scenario: t.scenario,
          interval: t.interval,
          maintenance: maintenance && +maintenance.end > now ? maintenance.end : null,
          lastSample: t.lastSample,
          failures: t.failures,
          nextAt: t.nextAt,
          runState,
          sample:
            recent?.revision === t.revision && (status === 'collected' || status === 'missing')
              ? recent.sample
              : null,
          fixture: endpoint?.origin === fixtureOrigin,
          expected: endpoint?.expected ?? null,
          timeout: endpoint?.timeout ?? null,
        };
      },
    );
    const rules = await db
      .select({ rule: alertRules, instance: alertInstances })
      .from(alertRules)
      .leftJoin(
        alertInstances,
        and(eq(alertInstances.workspaceId, alertRules.workspaceId), eq(alertInstances.ruleId, alertRules.id)),
      )
      .where(eq(alertRules.workspaceId, workspaceId));
    const notifications = await db
      .select()
      .from(notices)
      .where(eq(notices.workspaceId, workspaceId))
      .orderBy(desc(notices.createdAt))
      .limit(100);
    return c.json({
      items,
      resources,
      rules,
      notifications,
      metrics,
      origins: ['owner', 'admin'].includes(c.get('workspace').role) ? origins(workspaceId) : [],
    });
  });
  router.post('/targets', manage, async (c) => {
    const data = await input(c, targetInput);
    return c.json(
      await write(c, async (tx) => {
        const [row] = await tx
          .select({ r: cloudResources, a: cloudAccounts })
          .from(cloudResources)
          .innerJoin(
            cloudAccounts,
            and(
              eq(cloudAccounts.id, cloudResources.cloudAccountId),
              eq(cloudAccounts.workspaceId, cloudResources.workspaceId),
              eq(cloudAccounts.providerId, cloudResources.providerId),
            ),
          )
          .where(and(eq(cloudResources.workspaceId, ws(c)), eq(cloudResources.id, data.resourceId)))
          .for('update');
        if (!row) return reject('Resource unavailable', 404);
        if (
          row.a.providerId !== 'mock' ||
          row.r.kind !== 'compute_instance' ||
          !deps.registry.get('mock').monitoring?.capabilities.simulated
        )
          return reject('Monitoring unsupported', 400);
        if (row.a.status !== 'connected' || row.r.deletedAt || row.r.status === 'deleted_upstream')
          return reject('Account or resource unavailable');
        return add(tx, c, {
          ...data,
          kind: 'mock',
          accountId: row.a.id,
          externalResource: row.r.externalId,
          externalAccount: row.a.externalAccountId,
          label: row.r.name,
        });
      }),
      202,
    );
  });
  router.post('/uptime', manage, async (c) => {
    const data = await input(c, uptimeInput);
    if (!origins(ws(c)).includes(data.origin)) return reject('Endpoint not approved for this workspace', 403);
    return c.json(
      await write(c, async (tx) => {
        const result = await add(tx, c, { kind: 'http', label: data.origin, interval: data.interval });
        const inserted = await tx
          .insert(uptimeMonitors)
          .values({
            workspaceId: ws(c),
            targetId: result.targetId,
            origin: data.origin,
            expected: data.expected,
            timeout: data.timeout,
          })
          .onConflictDoNothing()
          .returning();
        if (!inserted.length) return reject('Endpoint already monitored');
        return result;
      }),
      202,
    );
  });
  router.get('/targets/:id/series', read, async (c) => {
    const query = seriesQuery.safeParse(c.req.query());
    if (!query.success) return reject('Choose 1–168 hours and up to 240 points', 400);
    const [t] = await db
      .select()
      .from(targets)
      .where(targetKey(ws(c), id(c)));
    if (!t) return reject('Monitoring target unavailable', 404);
    const rows = await db
      .select({
        id: runs.id,
        at: runs.createdAt,
        state: runs.state,
        sample: runs.sample,
        duration: runs.duration,
        latency: uptimeResults.latency,
        code: uptimeResults.code,
        recovered: uptimeResults.recovered,
      })
      .from(runs)
      .leftJoin(
        uptimeResults,
        and(
          eq(uptimeResults.workspaceId, runs.workspaceId),
          eq(uptimeResults.runId, runs.id),
          eq(uptimeResults.targetId, runs.targetId),
        ),
      )
      .where(
        and(
          eq(runs.workspaceId, ws(c)),
          eq(runs.targetId, t.id),
          gt(runs.createdAt, new Date(Date.now() - query.data.hours * 3600000)),
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(query.data.limit);
    return c.json({
      items: rows.reverse(),
      source: t.kind,
      simulated: t.kind === 'mock' || t.label === fixtureOrigin,
    });
  });
  router.post('/targets/:id/collect', refresh, async (c) => {
    await input(c, z.object({}).strict());
    return c.json(
      await write(c, async (tx) => {
        const runId = await requestCollection(tx, await requireTarget(tx, c));
        await audit(tx, c, 'refresh', runId);
        return { runId };
      }),
      202,
    );
  });
  router.post('/targets/:id/settings', manage, async (c) => {
    const data = await input(c, targetEdit.extend({ expected: uptimeInput.shape.expected.optional() }));
    await write(c, async (tx) => {
      const t = await requireTarget(tx, c);
      if ((t.kind === 'http' && data.scenario) || (t.kind === 'mock' && data.expected))
        return reject('Mismatched settings', 400);
      if (data.expected)
        await tx
          .update(uptimeMonitors)
          .set({ expected: data.expected })
          .where(and(eq(uptimeMonitors.workspaceId, ws(c)), eq(uptimeMonitors.targetId, t.id)));
      await tx
        .update(runs)
        .set({ state: 'cancelled', claim: null })
        .where(
          and(
            eq(runs.workspaceId, ws(c)),
            eq(runs.targetId, t.id),
            inArray(runs.state, ['queued', 'running']),
          ),
        );
      await tx
        .update(targets)
        .set({
          enabled: data.enabled,
          interval: data.interval,
          scenario: data.scenario,
          revision: t.revision + 1,
          nextAt: new Date(Math.max(Date.now(), (t.lastRequest?.getTime() ?? 0) + 5000)),
          status: 'missing',
        })
        .where(targetKey(ws(c), t.id));
      await audit(tx, c, 'settings', t.id);
    });
    return c.json({ ok: true });
  });
  router.post('/rules', manage, async (c) => {
    const data = await input(c, ruleInput);
    return c.json(
      await write(c, async (tx) => {
        const t = await requireTarget(tx, c, data.targetId);
        if (
          (data.kind === 'endpoint' && t.kind !== 'http') ||
          (t.kind === 'http' && ['cpu', 'memory', 'disk'].includes(data.kind))
        )
          return reject('Rule unsupported on this target', 400);
        const [row] = await tx
          .insert(alertRules)
          .values({ ...data, id: randomUUID(), workspaceId: ws(c) })
          .onConflictDoNothing()
          .returning();
        if (!row) return reject('This rule already exists');
        await audit(tx, c, 'rule_created', row.id);
        return { id: row.id };
      }),
      201,
    );
  });
  router.post('/targets/:id/maintenance', manage, async (c) => {
    const { minutes } = await input(c, maintenanceInput);
    await write(c, async (tx) => {
      const t = await requireTarget(tx, c);
      const window = { start: new Date(), end: new Date(Date.now() + minutes * 60000) };
      await tx
        .insert(maintenanceWindows)
        .values({ workspaceId: ws(c), targetId: t.id, ...window })
        .onConflictDoUpdate({
          target: [maintenanceWindows.workspaceId, maintenanceWindows.targetId],
          set: window,
        });
      await audit(tx, c, 'maintenance', t.id);
    });
    return c.json({ ok: true });
  });
  router.post('/notifications/:id/read', manage, async (c) => {
    await input(c, z.object({}).strict());
    await write(c, async (tx) => {
      if (!(await acknowledgeInApp(tx, ws(c), id(c), 'monitoring')))
        return reject('Notification unavailable', 404);
      await audit(tx, c, 'notification_read', id(c));
    });
    return c.json({ ok: true });
  });
  return router;
}
