import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  and,
  billingAccounts,
  billingMappings,
  billingRuns,
  billingSettings,
  billingSources,
  budgetAlerts,
  budgetHistory,
  budgets,
  cloudAccounts,
  count,
  desc,
  eq,
  evaluateBudgets,
  exchangeRates,
  explore,
  inArray,
  isNull,
  listPayers,
  managementTransaction,
  requestBilling,
  sourceKey,
  staleBilling,
  type Transaction,
} from '@cloudpilot/db';
import { billingCapabilities, reject } from '@cloudpilot/provider-core';
import {
  billingAccountInput,
  budgetInput,
  currency,
  explorerQuery,
  historicalRate,
  redactString,
} from '@cloudpilot/shared';
import { recordAuditLog } from '../audit.js';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';

type Ctx = Context<AppEnv>;
const ws = (c: Ctx) => c.get('workspace').workspaceId;
async function input<S extends z.ZodTypeAny>(c: Ctx, schema: S): Promise<z.output<S>> {
  const raw = await c.req.text();
  if (raw.length > 12000 || redactString(raw) !== raw) return reject('Invalid financial request', 400);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return reject('Expected JSON', 400);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) return reject('Check the supplied values, currencies and date range', 400);
  return parsed.data;
}
async function audit(tx: Transaction, c: Ctx, action: string, id: string) {
  await recordAuditLog(tx, {
    workspaceId: ws(c),
    actorUserId: c.get('authUser').id,
    actorRole: c.get('workspace').role,
    action: 'finance.' + action,
    targetType: 'finance',
    targetId: id,
    outcome: 'success',
  });
}
async function mapAccounts(tx: Transaction, workspaceId: string, billingId: string, accountIds: string[]) {
  if (accountIds.length) {
    const cloud = await tx
      .select({ id: cloudAccounts.id })
      .from(cloudAccounts)
      .where(
        and(
          eq(cloudAccounts.workspaceId, workspaceId),
          eq(cloudAccounts.providerId, 'mock'),
          inArray(cloudAccounts.id, accountIds),
        ),
      )
      .for('update');
    if (cloud.length !== accountIds.length)
      return reject('Select distinct Mock Cloud accounts from this workspace', 400);
    const existing = await tx
      .select()
      .from(billingMappings)
      .where(
        and(eq(billingMappings.workspaceId, workspaceId), inArray(billingMappings.accountId, accountIds)),
      );
    if (existing.some((m) => m.billingId !== billingId))
      return reject('An infrastructure account already has a payer');
  }
  await tx
    .delete(billingMappings)
    .where(and(eq(billingMappings.workspaceId, workspaceId), eq(billingMappings.billingId, billingId)));
  if (accountIds.length)
    await tx
      .insert(billingMappings)
      .values(accountIds.map((accountId) => ({ workspaceId, billingId, accountId })));
}
export function createFinOpsRouter(deps: AppDeps) {
  const { db, registry } = deps;
  const router = new Hono<AppEnv>();
  const read = requireWorkspacePermission(deps, 'cost:read');
  const manage = requireWorkspacePermission(deps, 'billing:manage');
  const budget = requireWorkspacePermission(deps, 'budget:manage');
  const write = <T>(c: Ctx, fn: (tx: Transaction) => Promise<T>) => managementTransaction(db, ws(c), fn);
  const settings = async (workspaceId: string) =>
    (await db.select().from(billingSettings).where(eq(billingSettings.workspaceId, workspaceId)))[0]
      ?.currency ?? 'USD';
  router.use('*', requireAuth(deps));
  router.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (
      c.req.method !== 'GET' &&
      (!c.req.header('content-type')?.startsWith('application/json') ||
        (origin && !deps.config.webOrigins.includes(origin)))
    )
      return reject('Invalid origin or content type', 403);
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  router.get('/accounts', read, async (c) => {
    const workspaceId = ws(c);
    const mappings = await db
      .select()
      .from(billingMappings)
      .where(eq(billingMappings.workspaceId, workspaceId));
    const items = (await listPayers(db, workspaceId)).map((a) => ({
      ...a,
      stale: staleBilling(a),
      accountIds: mappings.filter((m) => m.billingId === a.id).map((m) => m.accountId),
    }));
    const infrastructure = await db
      .select({ id: cloudAccounts.id, name: cloudAccounts.displayName })
      .from(cloudAccounts)
      .where(and(eq(cloudAccounts.workspaceId, workspaceId), eq(cloudAccounts.providerId, 'mock')));
    const capabilities = billingCapabilities(registry.has('mock') ? registry.get('mock').billing : undefined);
    return c.json({ items, infrastructure, capabilities, currency: await settings(workspaceId) });
  });
  router.post('/accounts', manage, async (c) => {
    const data = await input(c, billingAccountInput);
    if (!registry.has('mock') || !registry.get('mock').billing?.costs)
      return reject('Mock billing unavailable');
    const workspaceId = ws(c),
      id = randomUUID();
    const runId = await write(c, async (tx) => {
      const [created] = await tx
        .insert(billingAccounts)
        .values({ id, workspaceId, provider: data.provider, payer: data.payer, currency: data.currency })
        .onConflictDoNothing()
        .returning();
      if (!created) return reject('This payer is already connected');
      const [source] = await tx
        .insert(billingSources)
        .values({ workspaceId, billingId: id, refreshHours: data.refreshHours, nextAt: new Date() })
        .returning();
      await mapAccounts(tx, workspaceId, id, data.accountIds);
      await audit(tx, c, 'account_created', id);
      return requestBilling(tx, source!, 'initial');
    });
    return c.json({ id, runId }, 202);
  });
  router.post('/accounts/:id/mappings', manage, async (c) => {
    const data = await input(
      c,
      z
        .object({
          accountIds: z.array(z.string().uuid()).max(100),
          refreshHours: z.number().int().min(12).max(24),
        })
        .strict(),
    );
    const id = c.req.param('id');
    await write(c, async (tx) => {
      const updated = await tx
        .update(billingSources)
        .set({ refreshHours: data.refreshHours, nextAt: new Date(Date.now() + data.refreshHours * 3600000) })
        .where(sourceKey(ws(c), id))
        .returning();
      if (!updated.length) return reject('Unknown payer', 404);
      await mapAccounts(tx, ws(c), id, data.accountIds);
      await audit(tx, c, 'mapping_changed', id);
    });
    return c.json({ ok: true });
  });
  router.post('/accounts/:id/sync', manage, async (c) => {
    await input(c, z.object({}).strict());
    const id = c.req.param('id');
    const runId = await write(c, async (tx) => {
      const [source] = await tx
        .select()
        .from(billingSources)
        .where(sourceKey(ws(c), id));
      if (!source) return reject('Unknown payer', 404);
      const run = await requestBilling(tx, source, 'manual');
      await audit(tx, c, 'sync_requested', run);
      return run;
    });
    return c.json({ runId }, 202);
  });
  router.get('/runs', read, async (c) => {
    const account = c.req.query('account');
    const items = await db
      .select({
        id: billingRuns.id,
        billingId: billingRuns.billingId,
        start: billingRuns.start,
        end: billingRuns.end,
        pages: billingRuns.pages,
        status: billingRuns.status,
        trigger: billingRuns.trigger,
        createdAt: billingRuns.createdAt,
        error: billingRuns.error,
      })
      .from(billingRuns)
      .where(
        and(eq(billingRuns.workspaceId, ws(c)), account ? eq(billingRuns.billingId, account) : undefined),
      )
      .orderBy(desc(billingRuns.createdAt))
      .limit(50);
    return c.json({ items });
  });
  router.get('/costs', read, async (c) => {
    const q = explorerQuery.safeParse(c.req.query());
    if (!q.success) return reject('Choose a valid range of at most 366 days and supported filters', 400);
    if (
      q.data.account &&
      !(
        await db
          .select()
          .from(billingSources)
          .where(sourceKey(ws(c), q.data.account))
      ).length
    )
      return reject('Unknown payer', 404);
    return c.json(await explore(db, ws(c), q.data, await settings(ws(c))));
  });
  router.post('/settings', manage, async (c) => {
    const data = await input(c, z.object({ currency }).strict());
    await write(c, async (tx) => {
      await tx
        .insert(billingSettings)
        .values({ ...data, workspaceId: ws(c) })
        .onConflictDoUpdate({ target: billingSettings.workspaceId, set: data });
      await audit(tx, c, 'reporting_currency_changed', ws(c));
    });
    return c.json(data);
  });
  router.get('/rates', read, async (c) =>
    c.json({
      items: await db
        .select()
        .from(exchangeRates)
        .where(eq(exchangeRates.workspaceId, ws(c)))
        .orderBy(desc(exchangeRates.date))
        .limit(100),
    }),
  );
  router.post('/rates', manage, async (c) => {
    const data = await input(c, historicalRate);
    await write(c, async (tx) => {
      const rows = await tx
        .insert(exchangeRates)
        .values({ ...data, workspaceId: ws(c) })
        .onConflictDoNothing()
        .returning();
      if (!rows.length) return reject('A rate already exists for this date and direction');
      await audit(tx, c, 'rate_recorded', data.date);
      await evaluateBudgets(tx, ws(c));
    });
    return c.json({ ok: true }, 201);
  });
  router.post('/budgets', budget, async (c) => {
    const data = await input(c, budgetInput);
    const id = randomUUID();
    await write(c, async (tx) => {
      const targetAccount = data.scope === 'account' ? data.target : null;
      if (
        targetAccount &&
        !(
          await tx
            .select()
            .from(billingSources)
            .where(sourceKey(ws(c), targetAccount))
        ).length
      )
        return reject('Unknown payer', 404);
      if (data.scope === 'provider' && data.target !== 'mock') return reject('Unsupported provider', 400);
      await tx.insert(budgets).values({ ...data, targetAccount, workspaceId: ws(c), id });
      await audit(tx, c, 'budget_created', id);
      await evaluateBudgets(tx, ws(c));
    });
    return c.json({ id }, 201);
  });
  router.get('/budgets', read, async (c) => {
    const rows = await db
      .select()
      .from(budgets)
      .where(eq(budgets.workspaceId, ws(c)))
      .orderBy(desc(budgets.createdAt));
    const items = await Promise.all(
      rows.map(async (row) => ({ ...row, latest: (await budgetHistory(db, ws(c), row.id, 1))[0] ?? null })),
    );
    const alerts = await db
      .select()
      .from(budgetAlerts)
      .where(eq(budgetAlerts.workspaceId, ws(c)))
      .orderBy(desc(isNull(budgetAlerts.readAt)), desc(budgetAlerts.createdAt))
      .limit(100);
    const [unread] = await db
      .select({ total: count() })
      .from(budgetAlerts)
      .where(and(eq(budgetAlerts.workspaceId, ws(c)), isNull(budgetAlerts.readAt)));
    return c.json({ items, alerts, unread: unread!.total });
  });
  router.get('/budgets/:id/history', read, async (c) =>
    c.json({ items: await budgetHistory(db, ws(c), c.req.param('id'), 100) }),
  );
  router.post('/alerts/:id/read', requireWorkspacePermission(deps, 'notification:manage'), async (c) => {
    await input(c, z.object({}).strict());
    const id = c.req.param('id');
    await write(c, async (tx) => {
      const updated = await tx
        .update(budgetAlerts)
        .set({ readAt: new Date() })
        .where(and(eq(budgetAlerts.workspaceId, ws(c)), eq(budgetAlerts.id, id), isNull(budgetAlerts.readAt)))
        .returning();
      if (!updated.length) return reject('Alert unavailable', 404);
      await audit(tx, c, 'alert_read', id);
    });
    return c.json({ ok: true });
  });
  return router;
}
