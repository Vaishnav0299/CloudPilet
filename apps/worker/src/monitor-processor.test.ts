import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { createTestDatabase } from '@cloudpilot/db/testing';
import {
  workspaces,
  cloudAccounts,
  cloudResources,
  monitoringSources,
  monitoringTargets as targets,
  monitoringRuns as runs,
  alertRules,
  alertInstances,
  maintenanceWindows,
  uptimeMonitors,
  uptimeResults,
  monitoringNotifications as notices,
  managementTransaction,
  requestCollection,
  watchMonitoring,
  eq,
  type Database,
  type Target,
} from '@cloudpilot/db';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { metrics, type Scenario, type MonitorJob, type RuleKind } from '@cloudpilot/shared';
import { collectMonitoring, scanMonitoring } from './monitor-processor.js';

const mock = new MockCloudProvider();
const adapter = mock.monitoring;
describe('monitoring collection, retention of identity and alert transitions', () => {
  let db: Database, close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
  }, 60000);
  afterAll(async () => close());
  async function fixture(scenario: Scenario = 'normal', kinds: RuleKind[] = [], consecutive = 1) {
    const workspaceId = randomUUID(),
      accountId = randomUUID(),
      resourceId = randomUUID(),
      targetId = randomUUID();
    await db.insert(workspaces).values({ id: workspaceId, name: 'Lab', slug: workspaceId });
    await db.insert(cloudAccounts).values({
      id: accountId,
      workspaceId,
      providerId: 'mock',
      displayName: 'Test account',
      externalAccountId: 'a',
      secretRef: 'private',
      capabilities: await mock.detectCapabilities(),
    });
    await db.insert(cloudResources).values({
      id: resourceId,
      workspaceId,
      cloudAccountId: accountId,
      providerId: 'mock',
      name: 'Test VM',
      region: 'local',
      kind: 'compute_instance',
      status: 'active',
      externalId: 'r',
    });
    await db.insert(monitoringSources).values({ workspaceId, kind: 'mock', definitions: metrics });
    const [target] = await db
      .insert(targets)
      .values({
        workspaceId,
        id: targetId,
        label: 'Test VM',
        kind: 'mock',
        interval: 300,
        scenario,
        accountId,
        resourceId,
        externalAccount: 'a',
        externalResource: 'r',
      })
      .returning();
    for (const kind of kinds)
      await db.insert(alertRules).values({
        workspaceId,
        id: randomUUID(),
        targetId,
        kind,
        consecutive,
        threshold: kind === 'queue_backlog' ? 1 : 92,
      });
    return target!;
  }
  async function enqueue(t: Target) {
    return managementTransaction(db, t.workspaceId, async (tx) => {
      const [target] = await tx.select().from(targets).where(eq(targets.id, t.id));
      const now = new Date(Math.max(Date.now(), +(target!.lastRequest ?? 0) + 5001));
      return { workspaceId: t.workspaceId, targetId: t.id, runId: await requestCollection(tx, target!, now) };
    });
  }
  const read = async (job: MonitorJob) => (await db.select().from(runs).where(eq(runs.id, job.runId)))[0]!;
  const feed = (t: Target) => db.select().from(notices).where(eq(notices.workspaceId, t.workspaceId));
  const alerts = (t: Target) =>
    db.select().from(alertInstances).where(eq(alertInstances.workspaceId, t.workspaceId));
  it('deduplicates active work and redeliveries and rejects cross-workspace jobs', async () => {
    const target = await fixture(),
      job = await enqueue(target),
      collect = vi.fn(adapter.collect);
    expect(await enqueue(target)).toEqual(job);
    await collectMonitoring(
      db,
      { ...job, workspaceId: (await fixture()).workspaceId },
      { ...adapter, collect },
    );
    expect((await read(job)).state).toBe('queued');
    await collectMonitoring(db, job, { ...adapter, collect });
    await collectMonitoring(db, job, { ...adapter, collect });
    expect(collect).toHaveBeenCalledTimes(1);
    expect(await read(job)).toMatchObject({ attempts: 1, state: 'collected', sample: { health: 'healthy' } });
  });
  it('fences crashed workers, recovers stale claims and exhausts retries', async () => {
    const target = await fixture(),
      job = await enqueue(target);
    const publish = vi.fn(async () => {});
    const crash = async (attempts: number) =>
      db
        .update(runs)
        .set({ state: 'running', heartbeat: new Date(0), claim: randomUUID(), attempts })
        .where(eq(runs.id, job.runId));
    await crash(1);
    await scanMonitoring(db, publish);
    expect(publish).toHaveBeenCalledWith(job);
    expect(await read(job)).toMatchObject({ state: 'queued', claim: null });
    await crash(3);
    await scanMonitoring(db, publish);
    expect(await read(job)).toMatchObject({ state: 'failed', claim: null });
  });
  it('rejects changed upstream identity before committing a sample', async () => {
    const target = await fixture(),
      job = await enqueue(target);
    await collectMonitoring(db, job, {
      ...adapter,
      collect: async (query) => {
        await db
          .update(cloudResources)
          .set({ externalId: 'replaced' })
          .where(eq(cloudResources.id, target.resourceId!));
        return adapter.collect(query);
      },
    });
    expect(await read(job)).toMatchObject({ state: 'disconnected', sample: null });
  });
  it.each([
    ['missing', 'missing'],
    ['delayed', 'stale'],
    ['failure', 'failed'],
    ['denied', 'denied'],
  ] as const)('distinguishes %s from a zero measurement', async (scenario, state) => {
    const target = await fixture(scenario, ['missing']),
      job = await enqueue(target);
    await collectMonitoring(db, job, adapter);
    const run = await read(job);
    expect(run.state).toBe(state);
    expect(run.sample?.values.cpu ?? null).toBeNull();
    expect(await feed(target)).toHaveLength(1);
  });
  it('ends a hung collection without storing transport errors', async () => {
    const job = await enqueue(await fixture());
    await collectMonitoring(db, job, { ...adapter, collect: () => new Promise(() => {}) }, undefined, 5);
    expect(await read(job)).toMatchObject({ state: 'failed', sample: null });
  });
  it('suppresses notifications in maintenance, fires once per incident and recovers', async () => {
    const t = await fixture('high', ['cpu', 'memory', 'disk'], 2);
    const run = async () => collectMonitoring(db, await enqueue(t), adapter);
    await db.insert(maintenanceWindows).values({
      workspaceId: t.workspaceId,
      targetId: t.id,
      start: new Date(0),
      end: new Date(Date.now() + 60000),
    });
    await run();
    expect(await alerts(t)).toHaveLength(0);
    await db
      .update(maintenanceWindows)
      .set({ end: new Date(1) })
      .where(eq(maintenanceWindows.targetId, t.id));
    await run();
    expect((await alerts(t)).map((a) => a.state)).toEqual(['pending', 'pending', 'pending']);
    await run();
    await run();
    expect((await feed(t)).map((n) => n.event)).toEqual(['firing', 'firing', 'firing']);
    await db.update(targets).set({ scenario: 'normal' }).where(eq(targets.id, t.id));
    await run();
    await run();
    expect((await feed(t)).filter((n) => n.event === 'recovery')).toHaveLength(3);
    expect((await alerts(t)).every((a) => a.state === 'resolved')).toBe(true);
  });
  it('deduplicates endpoint failures and records one recovery with response latency', async () => {
    const workspaceId = randomUUID(),
      targetId = randomUUID();
    await db.insert(workspaces).values({ id: workspaceId, name: 'Status', slug: workspaceId });
    await db
      .insert(monitoringSources)
      .values({ workspaceId, kind: 'http', definitions: { availability: metrics.availability } });
    const origin = 'https://uptime.cloudpilot.test';
    const [t] = await db
      .insert(targets)
      .values({ workspaceId, id: targetId, kind: 'http', label: origin, interval: 300 })
      .returning();
    await db.insert(uptimeMonitors).values({ workspaceId, targetId, origin, timeout: 3000, expected: 200 });
    await db
      .insert(alertRules)
      .values({ id: randomUUID(), workspaceId, targetId, kind: 'endpoint', threshold: 1, consecutive: 2 });
    for (const available of [false, false, false, true, true]) {
      const job = await enqueue(t!);
      await collectMonitoring(db, job, adapter, async () => ({
        available,
        code: available ? 200 : 503,
        latency: 17,
      }));
    }
    const history = await db.select().from(uptimeResults).where(eq(uptimeResults.workspaceId, workspaceId));
    expect(history.filter((r) => r.recovered)).toMatchObject([{ available: true, latency: 17 }]);
    expect(history.filter((r) => !r.available)).toHaveLength(3);
    expect((await feed(t!)).map((n) => n.event).sort()).toEqual(['firing', 'recovery']);
    expect((await alerts(t!))[0]?.state).toBe('resolved');
  });
  it('does not mistake a completed missing sample for a stalled worker', async () => {
    const target = await fixture('missing', ['worker_failure']);
    await collectMonitoring(db, await enqueue(target), adapter);
    await watchMonitoring(db, new Date(Date.now() + 100000));
    expect(await feed(target)).toHaveLength(0);
  });
  it('observes a stopped worker and workspace-local backlog independently of collection', async () => {
    const t = await fixture('normal', ['queue_backlog', 'worker_failure']);
    const idle = await fixture('normal', ['queue_backlog']);
    const job = await enqueue(t);
    await watchMonitoring(db, new Date(Date.now() + 100000));
    expect(await feed(t)).toHaveLength(2);
    expect(await feed(idle)).toHaveLength(0);
    await collectMonitoring(db, job, adapter);
    await watchMonitoring(db);
    expect((await feed(t)).filter((n) => n.event === 'recovery')).toHaveLength(2);
  });
});
