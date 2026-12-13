import {
  and, checkApproval, cloudResources, eq, inArray, loadOperation, lt, managementTransaction,
  operationAttempts, operationOutbox as outbox, or, resourceContext, resourceLocks,
  resourceOperations as ops, resourceSnapshots, transition, type Database, type OperationRow, type Transaction,
} from '@cloudpilot/db';
import { digest, previewAction, ProviderError, withRateLimitRetry, type Execution, type ProviderRegistry } from '@cloudpilot/provider-core';
import { managementRef, type SecretStore } from '@cloudpilot/secrets';
import { cloudResourceStatusSchema, operationJob } from '@cloudpilot/shared';

export const operationsQueueName = 'resource-operations';
interface Deps { db: Database; registry: ProviderRegistry; store: SecretStore; timeoutMs?: number }
type Payload = { workspaceId: string; operationId: string };
type Publisher = (payload: Payload) => Promise<void>;

function attempt(tx: Transaction, op: OperationRow, phase: string, result: string) {
  return tx.insert(operationAttempts).values({ operationId: op.id, workspaceId: op.workspaceId, phase, result });
}

// PostgreSQL owns delivery. Keep the row until a worker claims it, including after Redis acknowledges a write.
export async function dispatchOperations(db: Database, publish: Publisher, now = new Date()) {
  const pending = await db.select().from(outbox).where(and(eq(outbox.dead, false), lt(outbox.nextAt, now)))
    .orderBy(outbox.nextAt).limit(50);
  for (const job of pending) {
    const { workspaceId, operationId } = job;
    const [claimed] = await db.update(outbox).set({ nextAt: new Date(+now + 30_000) })
      .where(and(eq(outbox.operationId, operationId), eq(outbox.dead, false), lt(outbox.nextAt, now))).returning();
    if (!claimed) continue;
    try {
      await publish(operationJob.parse({ workspaceId, operationId }));
    } catch {
      await managementTransaction(db, workspaceId, async tx => {
        const op = await loadOperation(tx, workspaceId, operationId);
        if (!['queued','verifying'].includes(op.status)) return;
        const attempts = claimed.attempts + 1;
        const dead = attempts >= 5;
        await tx.update(outbox).set({ attempts, dead, nextAt: new Date(+now + 1000 * 2 ** attempts) })
          .where(eq(outbox.operationId, operationId));
        await attempt(tx, op, 'delivery', 'QUEUE_UNAVAILABLE');
        if (dead) await transition(tx, op, op.status === 'verifying' ? 'unknown' : 'failed', null, 'DELIVERY_EXHAUSTED');
      });
    }
  }
}

export async function recoverOperations(db: Database, now = new Date()) {
  const stale = new Date(+now - 90_000);
  const rows = await db.select().from(ops).where(or(
    and(inArray(ops.status, ['awaiting_approval','queued']), lt(ops.expiresAt, now)),
    and(inArray(ops.status, ['running','verifying']), lt(ops.updatedAt, stale)),
  )).limit(100);
  for (const row of rows) {
    await managementTransaction(db, row.workspaceId, async tx => {
      const op = await loadOperation(tx, row.workspaceId, row.id);
      if (op.status !== row.status || +op.updatedAt !== +row.updatedAt) return;
      if (op.status === 'queued' || op.status === 'awaiting_approval') {
        await transition(tx, op, 'expired', null, 'APPROVAL_EXPIRED');
      } else {
        await tx.delete(outbox).where(eq(outbox.operationId, op.id));
        await transition(tx, op, 'unknown', null, 'WORKER_INTERRUPTED');
      }
    });
  }
}

async function bounded<T>(run: (signal: AbortSignal) => Promise<T>, ms: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(controller.signal), new Promise<never>((_, fail) => {
      timer = setTimeout(() => { controller.abort(); fail(new Error('Deadline')); }, ms);
    })]);
  } finally { clearTimeout(timer); }
}

async function verify(deps: Deps, job: Payload, reconcile: boolean) {
  return managementTransaction(deps.db, job.workspaceId, async tx => {
    const op = await loadOperation(tx, job.workspaceId, job.operationId);
    if (op.status !== 'verifying') return;
    const { ctx, access } = await resourceContext(tx, op.workspaceId, op.resourceId, op.requestedBy);
    const adapter = deps.registry.get(ctx.resource.providerId).management;
    const [receipt] = await tx.select().from(resourceSnapshots).where(and(
      eq(resourceSnapshots.operationId, op.id), eq(resourceSnapshots.workspaceId, op.workspaceId),
      eq(resourceSnapshots.resourceId, op.resourceId)));
    // The simulator commits its receipt atomically with the effect. A read never executes an action.
    if (!adapter || op.provider !== 'mock' || ctx.resource.providerId !== 'mock' ||
        !(await deps.store.getRealProviderReadiness()).ready) {
      return transition(tx, op, 'unknown', null, 'VERIFICATION_UNAVAILABLE');
    }
    if (!receipt) {
      await attempt(tx, op, 'reconcile', 'NO_SIMULATED_EFFECT');
      return transition(tx, op, reconcile ? 'failed' : 'unknown', null, 'NO_SIMULATED_EFFECT');
    }
    if (!reconcile && (access?.version !== op.credentialVersion || !access?.enabled || access.expiresAt <= new Date())) {
      return transition(tx, op, 'unknown', null, 'CREDENTIAL_CHANGED');
    }
    const verified = await withRateLimitRetry(n => bounded(signal => adapter.verify({
      ...op, resource: ctx.resource, operationId: op.id, attempt: n, signal,
    }, receipt.configuration), deps.timeoutMs ?? 5000), { maxAttempts: 3 });
    await attempt(tx, op, 'verify', verified ? 'VERIFIED' : 'UNVERIFIED');
    if (!verified) return transition(tx, op, 'unknown', null, 'VERIFICATION_MISMATCH');
    const { status, operationId: _id, ...metadata } = receipt.configuration;
    await tx.update(cloudResources).set({
      status: cloudResourceStatusSchema.parse(status), metadata, updatedAt: new Date(), lastSeenAt: new Date(),
    }).where(and(eq(cloudResources.workspaceId, op.workspaceId), eq(cloudResources.cloudAccountId, op.accountId),
      eq(cloudResources.id, op.resourceId)));
    return transition(tx, op, 'succeeded', null);
  });
}

export async function processOperation(payload: unknown, deps: Deps) {
  const job = operationJob.parse(payload);
  const { workspaceId, operationId } = job;
  const mode = await managementTransaction(deps.db, workspaceId, async tx => {
    const op = await loadOperation(tx, workspaceId, operationId);
    if (op.status !== 'queued' && !(op.status === 'verifying' && op.errorCode === 'RECONCILE_ONLY')) return;
    const [delivery] = await tx.delete(outbox).where(and(eq(outbox.operationId, op.id), eq(outbox.dead, false))).returning();
    if (!delivery) return;
    if (op.status === 'verifying') return 'reconcile';
    if (op.expiresAt <= new Date()) {
      await transition(tx, op, 'expired', null, 'APPROVAL_EXPIRED');
      return;
    }
    await transition(tx, op, 'running', null);
    return 'execute';
  });
  if (!mode) return;

  let dispatched = false;
  try {
    if (mode === 'reconcile') return await verify(deps, job, true);
    // Only explicit rate-limit refusals before acceptance are eligible for resubmission.
    const verifiedNext = await withRateLimitRetry(async n => managementTransaction(deps.db, workspaceId, async tx => {
      const op = await loadOperation(tx, workspaceId, operationId);
      if (op.status !== 'running') return false;
      const stop = async (reason: string) => {
        await attempt(tx, op, 'execute', reason);
        await transition(tx, op, 'failed', null, reason);
        return false;
      };
      const [lock] = await tx.select().from(resourceLocks).where(and(eq(resourceLocks.operationId, op.id),
        eq(resourceLocks.resourceId, op.resourceId), eq(resourceLocks.accountId, op.accountId),
        eq(resourceLocks.workspaceId, op.workspaceId)));
      const { ctx, access, unavailable, members } = await resourceContext(tx, workspaceId, op.resourceId, op.requestedBy);
      const adapter = deps.registry.get(ctx.resource.providerId).management;
      if (!lock || unavailable || !adapter || op.accountId !== ctx.accountId || op.provider !== ctx.resource.providerId ||
          op.credentialVersion !== access?.version || access?.secretRef !== managementRef(workspaceId, ctx.accountId)) {
        return stop('PRECONDITION_CHANGED');
      }
      const posture = await deps.store.getRealProviderReadiness();
      if (!posture.ready || posture.mode !== 'hardened' || !posture.tlsEnabled || !posture.rootTokenProhibitedOk) {
        return stop('SECURE_SECRETS_REQUIRED');
      }
      const secret = await deps.store.getSecret(access.secretRef);
      if (!adapter.authorize({ workspaceId, accountId: ctx.accountId, version: ctx.version,
        externalAccountId: ctx.externalAccountId, expiresAt: access.expiresAt.toISOString() }, secret)) {
        return stop('CREDENTIAL_INVALID');
      }
      const current = previewAction(adapter, ctx, op);
      if (digest(current) !== digest(op.preview) || (current.action.cost && !op.costConfirmed) ||
          !(await checkApproval(tx, op, members))) return stop('APPROVAL_OR_STATE_CHANGED');
      const input: Omit<Execution, 'signal'> = { ...op, resource: ctx.resource, operationId, attempt: n };
      dispatched = true;
      const result = await bounded(signal => adapter.execute({ ...input, signal }, secret), deps.timeoutMs ?? 5000);
      await tx.insert(resourceSnapshots).values({ workspaceId, operationId, resourceId: op.resourceId,
        accountId: op.accountId, configuration: result });
      await attempt(tx, op, 'execute', 'RECEIPT_STORED');
      if (op.params.simulation === 'interrupted') {
        await transition(tx, op, 'unknown', null, 'WORKER_INTERRUPTED');
        return false;
      }
      await transition(tx, op, 'verifying', null);
      return true;
    }).catch(async err => {
      if (err instanceof ProviderError && err.code === 'RATE_LIMITED') {
        dispatched = false;
        await deps.db.insert(operationAttempts).values({ ...job, phase: 'execute', result: 'RATE_LIMITED' });
        throw err;
      }
      // Never pass an ambiguous error into the provider retry loop.
      if (err instanceof ProviderError && err.code === 'PERMISSION_DENIED') {
        dispatched = false;
        throw new Error('PERMISSION_DENIED');
      }
      throw new Error('Execution unavailable');
    }), { maxAttempts: 3 });
    if (verifiedNext) await verify(deps, job, false);
  } catch (err) {
    await managementTransaction(deps.db, workspaceId, async tx => {
      const current = await loadOperation(tx, workspaceId, operationId);
      if (current.status !== 'running' && current.status !== 'verifying') return;
      const unknown = dispatched || current.status === 'verifying';
      const reason = unknown ? 'OUTCOME_UNCONFIRMED' : err instanceof ProviderError ? 'RATE_LIMITED' :
        err instanceof Error && err.message === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : 'REVALIDATION_FAILED';
      await attempt(tx, current, 'execution', reason);
      await transition(tx, current, unknown ? 'unknown' : 'failed', null, reason);
    });
  }
}
