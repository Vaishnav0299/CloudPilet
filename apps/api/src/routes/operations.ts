import { randomUUID } from 'node:crypto';
import {
  accountCredentialRefs as refs, and, asc, cloudAccounts, desc, eq, inArray,
  loadOperation, managementTransaction, operationApprovals, operationAttempts, operationEvents, operationOutbox,
  operationPolicies, operationView, queueOperation, readPolicy, resourceContext,
  resourceOperations as ops, resourceProtections, session, transition, type Transaction,
} from '@cloudpilot/db';
import { descriptor, digest, eligible, previewAction, reject } from '@cloudpilot/provider-core';
import { assertAccountSecretRef, managementRef } from '@cloudpilot/secrets';
import { accessInput, AppError, decisionInput, hasPermission, policySchema, previewInput,
  protectionSchema, requestInput, type ActionInput, type OperationPreview } from '@cloudpilot/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { recordAuditLog } from '../audit.js';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';
import { executeIdempotent } from '../middleware/idempotency.js';

type Ctx = Context<AppEnv>;
async function body<S extends z.ZodTypeAny>(c: Ctx, schema: S): Promise<z.output<S>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return reject('Invalid operation input', 400);
  return parsed.data;
}
const actor = (c: Ctx) => c.get('authUser').id;
const ws = (c: Ctx) => c.get('workspace').workspaceId;
const param = (c: Ctx, name: string) => c.req.param(name) ?? '';

async function secure(deps: AppDeps) {
  const health = await deps.secretStore.getRealProviderReadiness();
  return health.ready && health.mode === 'hardened' && health.tlsEnabled && health.rootTokenProhibitedOk;
}
async function requireVault(deps: AppDeps) {
  if (!(await secure(deps))) throw new AppError({ statusCode: 503, code: 'SECURE_SECRETS_REQUIRED',
    message: 'Management requires a healthy hardened OpenBao service.' });
}
async function fresh(tx: Transaction, c: Ctx, plan: OperationPreview) {
  if (!plan.freshLogin) return;
  const [row] = await tx.select({ createdAt: session.createdAt }).from(session).where(and(
    eq(session.id, c.get('sessionId')), eq(session.userId, actor(c))));
  if (!row || Date.now() - row.createdAt.getTime() > 300_000) reject('Sign in again within five minutes to confirm this action', 403);
}
async function evaluate(deps: AppDeps, tx: Transaction, workspaceId: string, userId: string, input: ActionInput) {
  const { ctx, unavailable } = await resourceContext(tx, workspaceId, input.resourceId, userId);
  if (unavailable) return reject(unavailable, 403);
  return { ctx, plan: previewAction(deps.registry.get(ctx.resource.providerId).management, ctx, input) };
}

export function createOperationsRouter(deps: AppDeps) {
  const router = new Hono<AppEnv>();
  const read = requireWorkspacePermission(deps, 'operation:read');
  const request = requireWorkspacePermission(deps, 'operation:request');
  const approve = requireWorkspacePermission(deps, 'operation:approve');
  const manage = requireWorkspacePermission(deps, 'operation:manage');
  const db = deps.db;
  router.use('*', requireAuth(deps));
  router.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && (!c.req.header('content-type')?.startsWith('application/json') ||
        (c.req.header('origin') && !deps.config.webOrigins.includes(c.req.header('origin')!)))) {
      return reject('Invalid request origin or content type', 403);
    }
    await next();
  });

  router.get('/provisioning-options', read, c => c.json({ enabled: false, items: [] }));
  router.get('/access', read, async c => {
    const ready = await secure(deps);
    const rows = await db.select({ account: cloudAccounts, access: refs }).from(cloudAccounts)
      .leftJoin(refs, and(eq(refs.workspaceId, cloudAccounts.workspaceId), eq(refs.accountId, cloudAccounts.id)))
      .where(eq(cloudAccounts.workspaceId, ws(c)));
    return c.json({ items: rows.map(({ account: a, access }) => ({
      accountId: a.id, supported: a.providerId === 'mock' && !!deps.registry.get(a.providerId).management, ready,
      version: access?.version ?? 0, expiresAt: access?.secretRef ? access.expiresAt : null,
      enabled: !!access?.enabled && access.expiresAt > new Date() && a.credentialVersion === access.inventoryVersion,
    })) });
  });

  router.post('/access/:accountId', manage, async c => {
    const { mode, expectedVersion } = await body(c, accessInput);
    const workspaceId = ws(c), accountId = param(c, 'accountId');
    if (mode !== 'disable') await requireVault(deps);
    const result = await managementTransaction(db, workspaceId, async tx => {
      const [account] = await tx.select().from(cloudAccounts).where(and(
        eq(cloudAccounts.id, accountId), eq(cloudAccounts.workspaceId, workspaceId))).for('update');
      if (!account || account.providerId !== 'mock') return reject('Management unavailable', 404);
      const adapter = deps.registry.get(account.providerId);
      if (!adapter.management) return reject('Management unsupported', 403);
      const [prior] = await tx.select().from(refs).where(and(eq(refs.accountId, accountId), eq(refs.workspaceId, workspaceId)));
      if (expectedVersion !== (prior?.version ?? 0)) return reject('Access changed. Refresh first.');
      const version = expectedVersion + 1;
      const enabled = mode === 'enable' || mode === 'rotate';
      const secretRef = managementRef(workspaceId, accountId);
      const expiresAt = new Date(Date.now() + 3600_000);
      if (enabled) {
        if (mode === 'rotate' && !prior?.secretRef) return reject('Enable access before rotating');
        if (account.status !== 'connected') return reject('Sync this account first');
        assertAccountSecretRef(account);
        const inventory = await adapter.validateCredentials(await deps.secretStore.getSecret(account.secretRef));
        if (inventory.externalAccountId !== account.externalAccountId) return reject('Account identity mismatch', 403);
        const identity = { accountId, workspaceId, version, externalAccountId: inventory.externalAccountId,
          expiresAt: expiresAt.toISOString() };
        const credential = adapter.management.issue(identity);
        if (!adapter.management.authorize(identity, credential)) return reject('Invalid management credential', 403);
        await deps.secretStore.putSecret(secretRef, credential);
      } else {
        if (!prior?.secretRef) return reject('No credential to disable or revoke');
        if (mode === 'revoke') await deps.secretStore.deleteSecret(secretRef);
      }
      const changes = { enabled, version, inventoryVersion: account.credentialVersion,
        expiresAt: enabled ? expiresAt : new Date(), secretRef: mode === 'revoke' ? null : secretRef };
      await tx.insert(refs).values({ accountId, workspaceId, ...changes })
        .onConflictDoUpdate({ target: [refs.workspaceId, refs.accountId], set: changes });
      const pending = await tx.select().from(ops).where(and(eq(ops.workspaceId, workspaceId),
        eq(ops.accountId, accountId), inArray(ops.status, ['queued','awaiting_approval']))).for('update');
      for (const op of pending) await transition(tx, op, 'cancelled', actor(c), 'CREDENTIAL_CHANGED');
      await recordAuditLog(tx, { workspaceId, actorUserId: actor(c), actorRole: c.get('workspace').role,
        targetType: 'cloud_account', targetId: accountId, action: 'management.' + mode, outcome: 'success',
        metadata: { version } });
      return { accountId, version, enabled };
    });
    return c.json(result);
  });

  router.get('/policy', read, async c => c.json((await readPolicy(db, ws(c))).policy));
  router.post('/policy', manage, async c => {
    if (c.get('workspace').role !== 'owner') return reject('Only the owner can change workspace policy', 403);
    const policy = await body(c, policySchema);
    const workspaceId = ws(c), revision = randomUUID();
    await managementTransaction(db, workspaceId, async tx => {
      await tx.insert(operationPolicies).values({ workspaceId, policy, revision })
        .onConflictDoUpdate({ target: operationPolicies.workspaceId, set: { policy, revision } });
      await recordAuditLog(tx, { workspaceId, actorUserId: actor(c), action: 'management.policy_updated',
        targetType: 'workspace', targetId: workspaceId, outcome: 'success', metadata: { revision } });
    });
    return c.json(policy);
  });
  router.get('/protections', read, async c => c.json({
    items: await db.select().from(resourceProtections).where(eq(resourceProtections.workspaceId, ws(c))),
  }));
  router.post('/protections/:resourceId', manage, async c => {
    const protection = await body(c, protectionSchema);
    const workspaceId = ws(c), resourceId = param(c,'resourceId'), revision = randomUUID();
    await managementTransaction(db, workspaceId, async tx => {
      const { ctx } = await resourceContext(tx, workspaceId, resourceId, actor(c));
      if (ctx.sourceProduction && protection.environment !== 'production') return reject('Production classification required', 403);
      await tx.insert(resourceProtections).values({ workspaceId, resourceId, accountId: ctx.accountId, protection, revision })
        .onConflictDoUpdate({ target: [resourceProtections.workspaceId, resourceProtections.resourceId], set: { protection, revision } });
      await recordAuditLog(tx, { workspaceId, actorUserId: actor(c), action: 'management.protection_updated',
        targetType: 'resource', targetId: resourceId, outcome: 'success', metadata: { revision } });
    });
    return c.json(protection);
  });

  router.get('/resources/:resourceId/actions', read, async c => {
    const workspaceId = ws(c), resourceId = param(c,'resourceId');
    const { ctx, unavailable } = await managementTransaction(db, workspaceId, tx =>
      resourceContext(tx, workspaceId, resourceId, actor(c)));
    const adapter = deps.registry.get(ctx.resource.providerId).management;
    const reason = !adapter ? 'Inventory only' : !(await secure(deps)) ? 'Hardened OpenBao required' : unavailable;
    const actions = reason ? [] : eligible(adapter, ctx).map(descriptor);
    const history = await db.select().from(ops).where(and(eq(ops.workspaceId, workspaceId), eq(ops.resourceId, resourceId)))
      .orderBy(desc(ops.createdAt)).limit(10);
    return c.json({ actions, protection: ctx.protection, dependencies: ctx.dependencies.map(d => d.id),
      history: history.map(operationView), reason: reason ?? (!actions.length ? 'No actions allowed under current policy or state.' : null) });
  });

  router.post('/preview', request, async c => {
    const input = await body(c, previewInput);
    await requireVault(deps);
    const { plan } = await managementTransaction(db, ws(c), tx => evaluate(deps, tx, ws(c), actor(c), input));
    return c.json(plan);
  });
  router.post('/operations', request, async c => {
    const input = await body(c, requestInput);
    const workspaceId = ws(c), requestedBy = actor(c);
    const key = c.req.header('Idempotency-Key')?.trim();
    if (!key || !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return reject('A valid Idempotency-Key is required', 400);
    await requireVault(deps);
    const requestHash = digest(input);
    // The shared cache replays HTTP responses. The durable unique key below also covers concurrent requests.
    return executeIdempotent({ db, c, workspaceId, rawBody: { requestedBy, input }, statusCode: 202,
      run: () => managementTransaction(db, workspaceId, async tx => {
        const [prior] = await tx.select().from(ops).where(and(eq(ops.workspaceId, workspaceId),
          eq(ops.requestedBy, requestedBy), eq(ops.idempotencyKey, key)));
        if (prior) {
          if (prior.requestHash !== requestHash) return reject('Idempotency key already used');
          return { operationId: prior.id };
        }
        const { ctx, plan } = await evaluate(deps, tx, workspaceId, requestedBy, input);
        if (plan.fingerprint !== input.fingerprint) return reject('Configuration changed. Preview again.');
        if (plan.action.cost && !input.costConfirmed) return reject('Cost acknowledgment required', 400);
        await fresh(tx, c, plan);
        const [op] = await tx.insert(ops).values({
          id: randomUUID(), workspaceId, accountId: ctx.accountId, resourceId: input.resourceId,
          action: input.action, params: input.params, status: 'requested', requestedBy, requestHash,
          idempotencyKey: key, preview: plan, credentialVersion: ctx.version, costConfirmed: input.costConfirmed,
          resourceName: ctx.resource.name, provider: ctx.resource.providerId,
          expiresAt: new Date(Date.now() + plan.approvalMinutes * 60000),
        }).returning();
        if (!op) return reject('Operation creation failed');
        await transition(tx, op, 'requested', requestedBy);
        await transition(tx, op, 'validating', requestedBy);
        if (plan.requiresApproval) await transition(tx, op, 'awaiting_approval', requestedBy);
        else await queueOperation(tx, op, requestedBy);
        return { operationId: op.id };
      }),
    });
  });

  router.get('/operations', read, async c => {
    const query = c.req.query();
    const rows = await db.select().from(ops).where(and(eq(ops.workspaceId, ws(c)),
      query.resourceId ? eq(ops.resourceId, query.resourceId) : undefined,
      query.accountId ? eq(ops.accountId, query.accountId) : undefined,
      query.provider ? eq(ops.provider, query.provider) : undefined,
    )).orderBy(desc(ops.createdAt), desc(ops.id));
    return c.json({ items: rows.map(operationView) });
  });
  router.get('/operations/:id', read, async c => {
    const op = await managementTransaction(db, ws(c), tx => loadOperation(tx, ws(c), param(c,'id')));
    return c.json(operationView(op));
  });
  router.get('/operations/:id/events', read, async c => {
    const workspaceId = ws(c), id = param(c,'id');
    await managementTransaction(db, workspaceId, tx => loadOperation(tx, workspaceId, id));
    const items = await db.select().from(operationEvents).where(and(eq(operationEvents.workspaceId, workspaceId),
      eq(operationEvents.operationId, id))).orderBy(asc(operationEvents.id));
    const attempts = await db.select().from(operationAttempts).where(and(eq(operationAttempts.workspaceId, workspaceId),
      eq(operationAttempts.operationId, id))).orderBy(asc(operationAttempts.id));
    return c.json({ items, attempts });
  });

  async function decide(c: Ctx, decision: 'approved' | 'rejected') {
    const data = await body(c, decisionInput);
    const workspaceId = ws(c), userId = actor(c);
    if (decision === 'approved') await requireVault(deps);
    const op = await managementTransaction(db, workspaceId, async tx => {
      const current = await loadOperation(tx, workspaceId, param(c,'id'));
      if (current.status !== 'awaiting_approval' || current.preview.fingerprint !== data.fingerprint) {
        return reject('Approval no longer matches the request');
      }
      if (current.expiresAt <= new Date()) return transition(tx, current, 'expired', userId, 'APPROVAL_EXPIRED');
      if (decision === 'approved') {
        const { plan } = await evaluate(deps, tx, workspaceId, current.requestedBy, current);
        if (digest(plan) !== digest(current.preview)) return reject('Preview changed. Submit a new request.');
        if (plan.independent && current.requestedBy === userId) return reject('A different owner or admin must approve', 403);
        await fresh(tx, c, plan);
      }
      await tx.insert(operationApprovals).values({ workspaceId, operationId: current.id, actor: userId,
        decision, fingerprint: data.fingerprint, expiresAt: current.expiresAt });
      const decided = await transition(tx, current, decision, userId);
      return decision === 'approved' ? queueOperation(tx, decided, userId) : decided;
    });
    return c.json(operationView(op), op.status === 'queued' ? 202 : 200);
  }
  router.post('/operations/:id/approve', approve, c => decide(c, 'approved'));
  router.post('/operations/:id/reject', approve, c => decide(c, 'rejected'));
  router.post('/operations/:id/cancel', request, async c => {
    const op = await managementTransaction(db, ws(c), async tx => {
      const current = await loadOperation(tx, ws(c), param(c,'id'));
      if (current.requestedBy !== actor(c) && !hasPermission(c.get('workspace').role, 'operation:approve')) return reject('Cannot cancel this request', 403);
      if (!['awaiting_approval','queued'].includes(current.status)) return reject('Only pending or queued work can be cancelled');
      return transition(tx, current, 'cancelled', actor(c));
    });
    return c.json(operationView(op));
  });
  router.post('/operations/:id/reconcile', request, async c => {
    await requireVault(deps);
    const op = await managementTransaction(db, ws(c), async tx => {
      const current = await loadOperation(tx, ws(c), param(c,'id'));
      if (current.status !== 'unknown') return reject('Only unknown outcomes need reconciliation');
      await tx.insert(operationOutbox).values({ workspaceId: ws(c), operationId: current.id })
        .onConflictDoUpdate({ target: operationOutbox.operationId, set: { nextAt: new Date(), dead: false, attempts: 0 } });
      return transition(tx, current, 'verifying', actor(c), 'RECONCILE_ONLY');
    });
    return c.json(operationView(op), 202);
  });
  return router;
}
