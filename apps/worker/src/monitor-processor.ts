import { randomUUID } from 'node:crypto';
import {
  and,
  asc,
  eq,
  inArray,
  lt,
  monitoringTargets as targets,
  monitoringRuns as runs,
  cloudAccounts,
  cloudResources,
  uptimeMonitors,
  uptimeResults,
  evaluateMonitoring,
  managementTransaction,
  requestCollection,
  runKeyFor,
  targetKey,
  type Target,
  type Database,
  type Transaction,
} from '@cloudpilot/db';
import {
  ProviderError,
  normalizeObservation,
  withRateLimitRetry,
  type MonitoringAdapter,
  type MonitoringTarget,
} from '@cloudpilot/provider-core';
import { monitorJob, staleSample, type MonitorJob, type Observation } from '@cloudpilot/shared';
import { probe, type UptimeResult } from './uptime.js';

export const monitorQueue = 'monitoring';
export async function scanMonitoring(
  db: Database,
  publish: (job: MonitorJob) => Promise<void>,
  now = new Date(),
) {
  const due = await db
    .select()
    .from(targets)
    .where(and(eq(targets.enabled, true), lt(targets.nextAt, now)))
    .orderBy(asc(targets.nextAt))
    .limit(50);
  for (const { workspaceId, id } of due)
    await managementTransaction(db, workspaceId, async (tx) => {
      const [current] = await tx.select().from(targets).where(targetKey(workspaceId, id));
      if (current?.enabled && current.nextAt <= now) await requestCollection(tx, current, now);
    });
  const deadline = new Date(+now - 60000);
  const expired = await db
    .select()
    .from(runs)
    .where(and(eq(runs.state, 'running'), lt(runs.heartbeat, deadline)))
    .limit(50);
  for (const { id, targetId, workspaceId } of expired)
    await managementTransaction(db, workspaceId, async (tx) => {
      const key = runKeyFor(workspaceId, targetId, id);
      const [run] = await tx.select().from(runs).where(key);
      if (!run || run.state !== 'running' || run.heartbeat >= deadline) return;
      const failed = run.attempts >= 3;
      await tx
        .update(runs)
        .set({ state: failed ? 'failed' : 'queued', heartbeat: now, claim: null })
        .where(key);
      if (failed) {
        const [target] = await tx
          .update(targets)
          .set({ status: 'failed' })
          .where(targetKey(workspaceId, targetId))
          .returning();
        if (target) await evaluateMonitoring(tx, target, { key: id, status: 'failed', now });
      }
    });
  const queued = await db
    .select()
    .from(runs)
    .where(eq(runs.state, 'queued'))
    .orderBy(asc(runs.createdAt))
    .limit(100);
  for (const { id: runId, targetId, workspaceId } of queued) await publish({ runId, targetId, workspaceId });
}
export async function pruneMonitoring(db: Database, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 30) throw Error('Invalid retention');
  await db
    .delete(runs)
    .where(
      and(
        lt(runs.createdAt, new Date(Date.now() - days * 86400000)),
        inArray(runs.state, [
          'collected',
          'failed',
          'stale',
          'missing',
          'denied',
          'disconnected',
          'unsupported',
          'cancelled',
        ]),
      ),
    );
}
async function identity(tx: Transaction, t: Target): Promise<MonitoringTarget | string> {
  if (!t.accountId || !t.resourceId) return 'unsupported';
  const [row] = await tx
    .select({
      account: cloudAccounts.externalAccountId,
      external: cloudResources.externalId,
      status: cloudAccounts.status,
      resourceStatus: cloudResources.status,
      deleted: cloudResources.deletedAt,
      provider: cloudAccounts.providerId,
      kind: cloudResources.kind,
    })
    .from(cloudResources)
    .innerJoin(
      cloudAccounts,
      and(
        eq(cloudResources.workspaceId, cloudAccounts.workspaceId),
        eq(cloudResources.cloudAccountId, cloudAccounts.id),
        eq(cloudResources.providerId, cloudAccounts.providerId),
      ),
    )
    .where(
      and(
        eq(cloudAccounts.workspaceId, t.workspaceId),
        eq(cloudAccounts.id, t.accountId),
        eq(cloudResources.id, t.resourceId),
      ),
    );
  if (
    !row ||
    row.deleted ||
    row.resourceStatus === 'deleted_upstream' ||
    row.external !== t.externalResource ||
    row.account !== t.externalAccount
  )
    return 'disconnected';
  if (row.provider !== 'mock' || row.kind !== 'compute_instance') return 'unsupported';
  if (row.status === 'permission_denied') return 'denied';
  if (row.status !== 'connected' && row.status !== 'syncing') return 'disconnected';
  return {
    workspaceId: t.workspaceId,
    accountId: t.accountId,
    resourceId: t.resourceId,
    externalAccount: row.account,
    externalResource: row.external,
  };
}

export async function collectMonitoring(
  db: Database,
  raw: unknown,
  adapter: MonitoringAdapter,
  check = probe,
  timeout = 5000,
) {
  const { workspaceId, targetId, runId } = monitorJob.parse(raw);
  const key = runKeyFor(workspaceId, targetId, runId),
    scope = targetKey(workspaceId, targetId);
  const claim = randomUUID();
  const start = await managementTransaction(db, workspaceId, async (tx) => {
    const [run] = await tx.select().from(runs).where(key);
    if (run?.state !== 'queued') return;
    const [target] = await tx.select().from(targets).where(scope);
    if (!target?.enabled || run.revision !== target.revision) {
      await tx.update(runs).set({ state: 'cancelled' }).where(key);
      return;
    }
    await tx
      .update(runs)
      .set({ claim, attempts: run.attempts + 1, heartbeat: new Date(), state: 'running' })
      .where(key);
    const [endpoint] =
      target.kind === 'http'
        ? await tx
            .select()
            .from(uptimeMonitors)
            .where(and(eq(uptimeMonitors.workspaceId, workspaceId), eq(uptimeMonitors.targetId, targetId)))
        : [];
    return { target, endpoint, resource: target.kind === 'mock' ? await identity(tx, target) : null };
  });
  if (!start) return;
  const { target, endpoint, resource } = start;
  const begin = Date.now();
  let sample: Observation | undefined,
    uptime: UptimeResult | undefined,
    status = 'collected';
  try {
    if (endpoint) {
      uptime = await check(workspaceId, endpoint);
      sample = {
        at: Date.now(),
        health: uptime.available ? 'healthy' : 'unavailable',
        values: {
          cpu: null,
          memory: null,
          disk: null,
          network: null,
          availability: uptime.available ? 100 : 0,
        },
      };
    } else if (typeof resource === 'string') status = resource;
    else if (resource && adapter.capabilities.simulated) {
      const result = await withRateLimitRetry(
        async () => {
          const ctrl = new AbortController();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            return await Promise.race([
              adapter.collect({
                target: resource,
                scenario: target.scenario,
                at: begin,
                signal: ctrl.signal,
              }),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                  ctrl.abort();
                  reject(Error('Timeout'));
                }, timeout);
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        },
        { maxAttempts: 3, baseDelayMs: 150, maxDelayMs: 800 },
      );
      if (staleSample(result.sample.at, target.interval)) status = 'stale';
      else {
        sample = normalizeObservation(result, resource, target.lastSample?.getTime() ?? null, Date.now());
        if (Object.values(sample.values).some((v) => v === null)) status = 'missing';
      }
    } else status = 'unsupported';
  } catch (error) {
    status =
      (error instanceof ProviderError && error.code === 'PERMISSION_DENIED') ||
      (error instanceof Error && error.message === 'Destination denied')
        ? 'denied'
        : 'failed';
  }
  await managementTransaction(db, workspaceId, async (tx) => {
    const [run] = await tx.select().from(runs).where(key);
    if (run?.state !== 'running' || run.claim !== claim) return;
    const [current] = await tx.select().from(targets).where(scope);
    if (!current?.enabled || current.revision !== run.revision) {
      await tx.update(runs).set({ state: 'cancelled', claim: null }).where(key);
      return;
    }
    if (current.kind === 'mock') {
      const fresh = await identity(tx, current);
      if (typeof fresh === 'string') {
        status = fresh;
        sample = undefined;
      }
    }
    const now = new Date();
    const observedAt = sample ? new Date(sample.at) : null;
    await tx
      .update(runs)
      .set({ state: status, claim: null, heartbeat: now, duration: +now - begin, sample, observedAt })
      .where(key);
    if (uptime)
      await tx
        .insert(uptimeResults)
        .values({
          ...uptime,
          workspaceId,
          targetId,
          runId,
          recovered: uptime.available && current.failures > 0,
        });
    const failures = uptime ? !uptime.available : status !== 'collected';
    await tx
      .update(targets)
      .set({
        status,
        failures: failures ? current.failures + 1 : 0,
        lastSample: observedAt ?? current.lastSample,
      })
      .where(scope);
    await evaluateMonitoring(tx, current, { key: runId, status, sample, now });
  });
}
