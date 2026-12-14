import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  billingAccounts,
  billingDaily,
  billingRuns,
  billingSources,
  budgetAlerts,
  budgets,
  eq,
  exchangeRates,
  evaluateBudgets,
  explore,
  managementTransaction,
  requestBilling,
  workspaces,
  type Database,
} from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderError, billingCapabilities, type BillingAdapter } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { amount, explorerQuery, units, type BillingJob } from '@cloudpilot/shared';
import { processBilling, scanBilling } from './billing-processor.js';

const adapter = new MockCloudProvider().billing;
const start = '2025-02-01',
  end = '2025-02-11';
const query = (group = 'category') => explorerQuery.parse({ start, end, group });
describe('billing synchronization and budget evaluation', () => {
  let db: Database, close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
  }, 60000);
  afterAll(async () => close());
  async function fixture() {
    const workspaceId = randomUUID(),
      billingId = randomUUID();
    await db.insert(workspaces).values({ id: workspaceId, name: 'Test', slug: workspaceId });
    await db
      .insert(billingAccounts)
      .values({ id: billingId, workspaceId, payer: 'example', provider: 'mock', currency: 'USD' });
    await db
      .insert(billingSources)
      .values({ workspaceId, billingId, refreshHours: 12, nextAt: new Date('2099-01-01') });
    return enqueue({ workspaceId, billingId });
  }
  async function enqueue({ workspaceId, billingId }: Pick<BillingJob, 'workspaceId' | 'billingId'>) {
    const runId = randomUUID();
    await db
      .insert(billingRuns)
      .values({ id: runId, workspaceId, billingId, start, end, credentialVersion: 1, trigger: 'manual' });
    return { workspaceId, billingId, runId };
  }
  const read = async (job: BillingJob) =>
    (await db.select().from(billingRuns).where(eq(billingRuns.id, job.runId)))[0]!;
  it('normalizes signed line items, usage and estimated states across pages exactly once', async () => {
    expect(billingCapabilities(adapter)).toEqual({
      costs: true,
      usage: true,
      credits: false,
      invoices: false,
      forecasts: false,
    });
    const job = await fixture();
    await processBilling(db, job, adapter);
    await processBilling(db, job, adapter);
    expect(await read(job)).toMatchObject({ status: 'succeeded', pages: 2, attempts: 1 });
    const result = await explore(db, job.workspaceId, query(), 'USD');
    expect(result.summary).toMatchObject({ count: 26, estimated: true, missingRates: 0 });
    const charges = Object.fromEntries(result.items.map((x) => [x.key, x.total]));
    expect(charges).toMatchObject({
      credit: '-2.5',
      discount: '-0.7',
      adjustment: '-0.12',
      refund: '-0.5',
      tax: '1.35',
      purchase: '8',
    });
    expect(result.summary.total).toBe(amount(units(charges.usage!) + units('5.53')));
    expect(result.summary.usage).toContainEqual({ unit: 'hours', value: '240' });
    const list = await explore(db, job.workspaceId, { ...query(), measure: 'list' }, 'USD');
    expect(list.summary).toMatchObject({ total: null, missingValues: 6 });
    expect(
      (await explore(db, job.workspaceId, { ...query('day'), page: 2, size: 3 }, 'USD')).items[0]?.key,
    ).toBe('2025-02-04');
  });
  it('keeps published data after a partial page failure and replaces a corrected partition atomically', async () => {
    const job = await fixture();
    await processBilling(db, job, adapter);
    const total = async () => (await explore(db, job.workspaceId, query(), 'USD')).summary.total!;
    const before = await total();
    const failed = await enqueue(job);
    await processBilling(db, failed, {
      ...adapter,
      costs: async (q) => {
        if (q.cursor) throw Error('sensitive provider failure');
        return adapter.costs(q);
      },
    });
    expect(await read(failed)).toMatchObject({
      status: 'partial',
      pages: 1,
      error: 'INVALID_OR_INCOMPLETE_DATA',
    });
    expect(await total()).toBe(before);
    await processBilling(db, await enqueue(job), {
      ...adapter,
      costs: async (q) => {
        const p = await adapter.costs(q);
        if (!q.cursor) p.items[0]!.billed = '4.57';
        return p;
      },
    });
    expect(await total()).toBe(amount(units(before) + units('1')));
    expect(
      (await db.select().from(billingDaily).where(eq(billingDaily.billingId, job.billingId))).length,
    ).toBe(10);
  });
  it('requires exact historical rates, preserves originals and never mixes currencies', async () => {
    const job = await fixture();
    await processBilling(db, job, adapter);
    const q = { ...query(), end: '2025-02-02' };
    const first = await explore(db, job.workspaceId, q, 'INR');
    expect(first.summary).toMatchObject({
      total: null,
      missingRates: 3,
      originals: [{ currency: 'USD', value: '12.42' }],
    });
    await db.insert(exchangeRates).values({
      workspaceId: job.workspaceId,
      date: start,
      source: 'USD',
      target: 'INR',
      rate: '81.25',
      provenance: 'test',
    });
    expect((await explore(db, job.workspaceId, q, 'INR')).summary.total).toBe('1009.125');
    expect((await explore(db, job.workspaceId, query(), 'INR')).summary.total).toBeNull();
  });
  it('deduplicates thresholds per period and withholds alerts for unavailable conversions', async () => {
    const job = await fixture();
    for (const currency of ['USD', 'INR'] as const)
      await db.insert(budgets).values({
        workspaceId: job.workspaceId,
        id: randomUUID(),
        currency,
        name: currency,
        scope: 'service',
        target: 'Compute',
        limit: '10',
        start,
        end,
        thresholds: [50, 100],
      });
    await processBilling(db, job, adapter);
    await managementTransaction(db, job.workspaceId, (tx) => evaluateBudgets(tx, job.workspaceId));
    expect(
      await db.select().from(budgetAlerts).where(eq(budgetAlerts.workspaceId, job.workspaceId)),
    ).toHaveLength(2);
  });
  it('rejects swapped tenants, wrong payer identities and duplicate source IDs', async () => {
    const job = await fixture(),
      other = await fixture();
    await processBilling(db, { ...job, workspaceId: other.workspaceId }, adapter);
    expect((await read(job)).status).toBe('queued');
    await processBilling(db, job, {
      ...adapter,
      identify: async () => ({ payer: 'wrong', currency: 'USD' }),
    });
    expect((await read(job)).status).toBe('failed');
    await processBilling(db, other, {
      ...adapter,
      costs: async (q) => {
        const p = await adapter.costs(q);
        p.items.push(p.items[0]!);
        return p;
      },
    });
    expect((await read(other)).status).toBe('failed');
    await expect(
      db.insert(billingRuns).values({
        id: randomUUID(),
        workspaceId: job.workspaceId,
        billingId: other.billingId,
        start,
        end,
        credentialVersion: 1,
        trigger: 'initial',
      }),
    ).rejects.toThrow();
  });
  it('keeps two native currencies distinct and applies a directional rate only to its day', async () => {
    const usd = await fixture();
    const workspaceId = usd.workspaceId;
    const billingId = randomUUID();
    await db
      .insert(billingAccounts)
      .values({ id: billingId, workspaceId, provider: 'mock', payer: 'other', currency: 'INR' });
    await db
      .insert(billingSources)
      .values({ billingId, workspaceId, refreshHours: 24, nextAt: new Date('2099-01-01') });
    const inr = await enqueue({ workspaceId, billingId });
    await processBilling(db, usd, adapter);
    await processBilling(db, inr, adapter);
    const day = { ...query('account'), end: '2025-02-02' };
    const before = await explore(db, workspaceId, day, 'USD');
    expect(before.summary.total).toBeNull();
    expect(before.summary.originals).toEqual(
      expect.arrayContaining([
        { currency: 'USD', value: '12.42' },
        { currency: 'INR', value: '745.2' },
      ]),
    );
    expect((await explore(db, workspaceId, { ...day, account: billingId }, 'INR')).summary.total).toBe(
      '745.2',
    );
    await db
      .insert(exchangeRates)
      .values({
        workspaceId,
        date: start,
        source: 'INR',
        target: 'USD',
        rate: '0.01',
        provenance: 'fixture',
      });
    expect((await explore(db, workspaceId, day, 'USD')).summary.total).toBe('19.872');
    expect((await explore(db, workspaceId, day, 'INR')).summary.total).toBeNull();
    expect(
      (await explore(db, workspaceId, { ...day, group: 'tag', tag: 'team' }, 'USD')).items.map((x) => x.key),
    ).toEqual(['Platform', 'Unallocated']);
  });
  it('resumes the committed cursor after a lost worker and rejects its late result', async () => {
    const job = await fixture();
    const requested: Array<string | null> = [];
    const delayed: BillingAdapter = {
      ...adapter,
      costs: async (q) => {
        requested.push(q.cursor);
        if (q.cursor) {
          await db
            .update(billingRuns)
            .set({ heartbeat: new Date(0) })
            .where(eq(billingRuns.id, job.runId));
          await scanBilling(db, async () => {});
          await processBilling(db, job, {
            ...adapter,
            costs: async (retry) => {
              requested.push(retry.cursor);
              return adapter.costs(retry);
            },
          });
        }
        return adapter.costs(q);
      },
    };
    await processBilling(db, job, delayed);
    expect(requested).toEqual([null, '2025-02-08', '2025-02-08']);
    expect(await read(job)).toMatchObject({ status: 'succeeded', attempts: 2, pages: 2 });
    expect((await explore(db, job.workspaceId, query(), 'USD')).summary.count).toBe(26);
  });
  it('marks missing days partial and rejects backward pagination', async () => {
    const job = await fixture();
    await processBilling(db, job, {
      ...adapter,
      costs: async (q) => {
        const p = await adapter.costs(q);
        return { ...p, items: p.items.filter((line) => line.chargeStart !== '2025-02-04') };
      },
    });
    expect((await read(job)).status).toBe('partial');
    expect((await explore(db, job.workspaceId, query(), 'USD')).summary.total).toBeNull();
    const bad = await enqueue(job);
    await processBilling(db, bad, {
      ...adapter,
      costs: async (q) => ({ ...(await adapter.costs(q)), next: q.start }),
    });
    expect((await read(bad)).status).toBe('failed');
  });
  it('backs off rate limits and bounds unresponsive provider calls', async () => {
    const job = await fixture();
    let calls = 0;
    await processBilling(db, job, {
      ...adapter,
      costs: async (q) => {
        if (++calls === 1)
          throw new ProviderError({
            providerId: 'mock',
            code: 'RATE_LIMITED',
            message: 'limit',
            retryAfterMs: 2,
          });
        return adapter.costs(q);
      },
    });
    expect(calls).toBe(3);
    const next = await enqueue(job);
    await processBilling(db, next, { ...adapter, costs: () => new Promise(() => {}) }, 10);
    expect(await read(next)).toMatchObject({ status: 'failed', error: 'UNAVAILABLE' });
  });
  it('blocks promotion on source rotation and recovers an interrupted lease', async () => {
    const job = await fixture();
    const rotated: BillingAdapter = {
      ...adapter,
      costs: async (q) => {
        await db
          .update(billingSources)
          .set({ credentialVersion: 2 })
          .where(eq(billingSources.billingId, job.billingId));
        return adapter.costs(q);
      },
    };
    await processBilling(db, job, rotated);
    expect((await read(job)).status).toBe('superseded');
    const lost = await fixture();
    await db
      .update(billingRuns)
      .set({ status: 'running', heartbeat: new Date(0), attempts: 1 })
      .where(eq(billingRuns.id, lost.runId));
    const jobs: BillingJob[] = [];
    await scanBilling(db, async (data) => {
      jobs.push(data);
    });
    expect(jobs).toContainEqual(lost);
    await processBilling(db, lost, adapter);
    expect(await read(lost)).toMatchObject({ attempts: 2, status: 'succeeded' });
  });
  it('schedules one historical job, repairs publication failure and deduplicates requests', async () => {
    const job = await fixture();
    await db
      .update(billingSources)
      .set({ nextAt: new Date(0) })
      .where(eq(billingSources.billingId, job.billingId));
    await expect(
      scanBilling(db, async () => {
        throw Error('offline');
      }),
    ).rejects.toThrow();
    const jobs: BillingJob[] = [];
    await scanBilling(db, async (data) => {
      jobs.push(data);
    });
    expect(jobs).toContainEqual(job);
    const [source] = await db
      .select()
      .from(billingSources)
      .where(eq(billingSources.billingId, job.billingId));
    const run = await managementTransaction(db, job.workspaceId, (tx) =>
      requestBilling(tx, source!, 'manual'),
    );
    expect(run).toBe(job.runId);
  });
});
