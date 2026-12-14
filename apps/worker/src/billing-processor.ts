import { randomUUID } from 'node:crypto';
import {
  and,
  asc,
  billingAccounts,
  billingDaily,
  billingRuns as runs,
  billingSources as sources,
  costRecords,
  eq,
  evaluateBudgets,
  lt,
  managementTransaction,
  requestBilling,
  sourceKey,
  sql,
  type Database,
  type Transaction,
} from '@cloudpilot/db';
import { ProviderError, withRateLimitRetry, type BillingAdapter } from '@cloudpilot/provider-core';
import {
  amount,
  billingJob,
  costLine,
  shiftDay,
  units,
  type BillingJob,
  type CostLine,
} from '@cloudpilot/shared';

export const billingQueue = 'billing-sync';
const runKey = (job: BillingJob) =>
  and(eq(runs.id, job.runId), eq(runs.workspaceId, job.workspaceId), eq(runs.billingId, job.billingId));
type Run = typeof runs.$inferSelect;
const payload = (r: Run): BillingJob => ({ workspaceId: r.workspaceId, billingId: r.billingId, runId: r.id });
const leaseMs = 90000;
async function finish(tx: Transaction, run: Run, status: string, error: string | null, now: Date) {
  await tx
    .update(runs)
    .set({ status, error, claim: null, heartbeat: now })
    .where(runKey(payload(run)));
  await tx.update(sources).set({ status }).where(sourceKey(run.workspaceId, run.billingId));
}
export async function scanBilling(
  db: Database,
  publish: (job: BillingJob) => Promise<void>,
  now = new Date(),
) {
  const due = await db
    .select()
    .from(sources)
    .where(lt(sources.nextAt, now))
    .orderBy(asc(sources.nextAt))
    .limit(50);
  for (const s of due)
    await managementTransaction(db, s.workspaceId, async (tx) => {
      const [current] = await tx.select().from(sources).where(sourceKey(s.workspaceId, s.billingId));
      if (current && current.nextAt <= now) await requestBilling(tx, current, 'scheduled', now);
    });
  const stale = new Date(+now - leaseMs);
  const expired = await db
    .select()
    .from(runs)
    .where(and(eq(runs.status, 'running'), lt(runs.heartbeat, stale)))
    .limit(50);
  for (const r of expired)
    await managementTransaction(db, r.workspaceId, async (tx) => {
      const [active] = await tx
        .select()
        .from(runs)
        .where(runKey(payload(r)));
      if (active?.status !== 'running' || active.heartbeat >= stale) return;
      await finish(
        tx,
        active,
        active.attempts < 3 ? 'queued' : active.pages ? 'partial' : 'failed',
        'INTERRUPTED',
        now,
      );
    });
  const queued = await db
    .select()
    .from(runs)
    .where(eq(runs.status, 'queued'))
    .orderBy(asc(runs.heartbeat))
    .limit(100);
  for (const r of queued) await publish(payload(r));
}

async function limited<T>(fn: (signal: AbortSignal) => Promise<T>, timeout: number) {
  return withRateLimitRetry(
    async () => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          fn(controller.signal),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(
                new ProviderError({ code: 'UNAVAILABLE', providerId: 'mock', message: 'Billing timeout' }),
              );
            }, timeout);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000 },
  );
}
const sum = (rows: CostLine[], key: 'billed' | 'effective' | 'list') =>
  rows.some((row) => row[key] === null) ? null : amount(rows.reduce((n, row) => n + units(row[key]!), 0n));

// Staged versions cannot become visible until all pages and expected days are present.
async function promote(tx: Transaction, run: Run, now: Date) {
  const { workspaceId, billingId, id: runId } = run;
  const lines = await tx
    .select()
    .from(costRecords)
    .where(
      and(
        eq(costRecords.workspaceId, workspaceId),
        eq(costRecords.billingId, billingId),
        eq(costRecords.runId, runId),
      ),
    );
  const days = new Map<string, CostLine[]>();
  for (const line of lines) {
    const rows = days.get(line.chargeStart) ?? [];
    rows.push(line);
    days.set(line.chargeStart, rows);
  }
  const values = [];
  for (let day = run.start; day < run.end; day = shiftDay(day, 1)) {
    const rows = days.get(day);
    if (!rows?.length) throw Error('Missing day');
    values.push({
      workspaceId,
      billingId,
      day,
      runId,
      currency: rows[0]!.currency,
      billed: sum(rows, 'billed')!,
      effective: sum(rows, 'effective'),
      list: sum(rows, 'list'),
      estimated: rows.some((r) => r.estimated),
    });
  }
  await tx
    .insert(billingDaily)
    .values(values)
    .onConflictDoUpdate({
      target: [billingDaily.workspaceId, billingDaily.billingId, billingDaily.day],
      set: {
        runId,
        billed: sql`excluded.billed`,
        effective: sql`excluded.effective`,
        list: sql`excluded.list`,
        estimated: sql`excluded.estimated`,
      },
    });
  await finish(tx, run, 'succeeded', null, now);
  await tx
    .update(sources)
    .set({
      lastSuccess: now,
      coverageStart: sql`coalesce(coverage_start,${run.start}::date)`,
      coverageEnd: run.end,
    })
    .where(sourceKey(workspaceId, billingId));
  await evaluateBudgets(tx, workspaceId, now);
}

export async function processBilling(db: Database, raw: unknown, adapter: BillingAdapter, timeout = 5000) {
  const job = billingJob.parse(raw);
  const { workspaceId, billingId } = job;
  const claim = randomUUID();
  const locked = <T>(fn: (tx: Transaction, run: Run) => Promise<T>, acquire = false) =>
    managementTransaction(db, workspaceId, async (tx) => {
      const [run] = await tx.select().from(runs).where(runKey(job));
      if (!run || (acquire ? run.status !== 'queued' : run.status !== 'running' || run.claim !== claim))
        return;
      const [source] = await tx.select().from(sources).where(sourceKey(workspaceId, billingId));
      if (!source || source.credentialVersion !== run.credentialVersion || source.secretRef !== null) {
        await finish(tx, run, 'superseded', 'SOURCE_CHANGED', new Date());
        return;
      }
      return fn(tx, run);
    });
  const claimed = await locked(async (tx, run) => {
    const [account] = await tx
      .select()
      .from(billingAccounts)
      .where(and(eq(billingAccounts.workspaceId, workspaceId), eq(billingAccounts.id, billingId)));
    if (!account || account.provider !== 'mock' || !adapter.costs) {
      await finish(tx, run, 'failed', 'UNSUPPORTED', new Date());
      return;
    }
    await tx
      .update(runs)
      .set({ status: 'running', claim, attempts: run.attempts + 1, heartbeat: new Date() })
      .where(runKey(job));
    await tx.update(sources).set({ status: 'running' }).where(sourceKey(workspaceId, billingId));
    return { account, run };
  }, true);
  if (!claimed) return;
  const {
    account: { payer, currency },
    run: { start, end },
  } = claimed;
  let cursor = claimed.run.cursor;
  try {
    const identity = await limited((signal) => adapter.identify({ payer, currency }, signal), timeout);
    if (identity.payer !== payer || identity.currency !== currency) throw Error('Identity mismatch');
    for (let page = claimed.run.pages; page < 100; page++) {
      const result = await limited(
        (signal) => adapter.costs!({ payer, currency, start, end, cursor, signal }),
        timeout,
      );
      if (
        result.payer !== payer ||
        result.currency !== currency ||
        !result.complete ||
        !result.items.length ||
        result.items.length > 500 ||
        (result.next !== null &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(result.next) ||
            result.next <= (cursor ?? start) ||
            result.next >= end))
      )
        throw Error('Incomplete page');
      const items = result.items.map((item) => {
        const line = costLine.parse(item);
        if (
          line.currency !== currency ||
          line.chargeStart < (cursor ?? start) ||
          line.chargeEnd > (result.next ?? end) ||
          line.chargeEnd !== shiftDay(line.chargeStart, 1)
        )
          throw Error('Partition mismatch');
        return { ...line, ...job };
      });
      const accepted = await locked(async (tx, run) => {
        if (run.cursor !== cursor || run.pages !== page) throw Error('Stale page');
        await tx.insert(costRecords).values(items);
        const now = new Date();
        await tx
          .update(runs)
          .set({ cursor: result.next, pages: page + 1, heartbeat: now })
          .where(runKey(job));
        if (!result.next) await promote(tx, run, now);
        return true;
      });
      if (!accepted || !result.next) return;
      cursor = result.next;
    }
    throw Error('Page limit');
  } catch (err) {
    const code = err instanceof ProviderError ? err.code : 'INVALID_OR_INCOMPLETE_DATA';
    await locked(async (tx, run) => finish(tx, run, run.pages ? 'partial' : 'failed', code, new Date()));
  }
}
