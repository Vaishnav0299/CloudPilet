import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import {
  amount,
  convert,
  isoDay,
  monthStart,
  rateKey,
  reached,
  shiftDay,
  units,
  type Currency,
  type ExplorerQuery,
} from '@cloudpilot/shared';
import type { Database } from './client.js';
import type { Transaction } from './operations.js';
import {
  billingAccounts as accounts,
  billingDaily as daily,
  billingRuns as runs,
  billingSources as sources,
  budgetAlerts,
  budgetEvaluations,
  budgets,
  costRecords as records,
  exchangeRates,
} from './schema.js';

type Reader = Database | Transaction;
type BillingSource = typeof sources.$inferSelect;
export const sourceKey = (ws: string, id: string) =>
  and(eq(sources.workspaceId, ws), eq(sources.billingId, id));

// Caller holds the workspace lock. Only one unfinished run is permitted per payer.
export async function requestBilling(
  tx: Transaction,
  source: BillingSource,
  trigger: 'initial' | 'manual' | 'scheduled',
  now = new Date(),
) {
  const { workspaceId, billingId, credentialVersion } = source;
  const [active] = await tx
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.workspaceId, workspaceId),
        eq(runs.billingId, billingId),
        inArray(runs.status, ['queued', 'running']),
      ),
    );
  if (active && active.credentialVersion === credentialVersion) return active.id;
  if (active) await tx.update(runs).set({ status: 'superseded', claim: null }).where(eq(runs.id, active.id));
  const today = isoDay(now);
  const start = source.coverageEnd
    ? [source.coverageEnd, monthStart(today, -1)].sort()[0]!
    : monthStart(today, -2);
  const id = randomUUID();
  await tx
    .insert(runs)
    .values({ id, workspaceId, billingId, trigger, credentialVersion, start, end: shiftDay(today, 1) });
  await tx
    .update(sources)
    .set({ status: 'queued', nextAt: new Date(+now + source.refreshHours * 3600000) })
    .where(sourceKey(workspaceId, billingId));
  return id;
}

export function listPayers(db: Reader, ws: string) {
  return db
    .select({
      id: accounts.id,
      payer: accounts.payer,
      provider: accounts.provider,
      currency: accounts.currency,
      refreshHours: sources.refreshHours,
      lastSuccess: sources.lastSuccess,
      coverageStart: sources.coverageStart,
      coverageEnd: sources.coverageEnd,
      status: sources.status,
      nextAt: sources.nextAt,
    })
    .from(accounts)
    .innerJoin(
      sources,
      and(eq(accounts.workspaceId, sources.workspaceId), eq(accounts.id, sources.billingId)),
    )
    .where(eq(accounts.workspaceId, ws))
    .orderBy(asc(accounts.payer));
}
type PayerRow = Awaited<ReturnType<typeof listPayers>>[number];
export const staleBilling = (a: PayerRow, now = new Date()) =>
  !a.lastSuccess || +now - +a.lastSuccess > (a.refreshHours + 1) * 3600000;

type Filter = Pick<ExplorerQuery, 'start' | 'end'> & Partial<ExplorerQuery>;
async function ledger(db: Reader, ws: string, q: Filter) {
  return db
    .select({ line: records, payer: accounts.payer, provider: accounts.provider })
    .from(records)
    .innerJoin(
      daily,
      and(
        eq(records.workspaceId, daily.workspaceId),
        eq(records.billingId, daily.billingId),
        eq(records.chargeStart, daily.day),
        eq(records.runId, daily.runId),
      ),
    )
    .innerJoin(
      accounts,
      and(eq(accounts.workspaceId, records.workspaceId), eq(accounts.id, records.billingId)),
    )
    .where(
      and(
        eq(records.workspaceId, ws),
        gte(records.chargeStart, q.start),
        lt(records.chargeStart, q.end),
        q.account ? eq(records.billingId, q.account) : undefined,
        q.provider ? eq(accounts.provider, q.provider) : undefined,
        q.service ? eq(records.service, q.service) : undefined,
        q.project ? eq(records.project, q.project) : undefined,
        q.environment ? eq(records.environment, q.environment) : undefined,
        q.category ? eq(records.category, q.category) : undefined,
        q.region ? eq(records.region, q.region) : undefined,
        q.resource ? eq(records.resource, q.resource) : undefined,
        q.state ? eq(records.estimated, q.state === 'estimated') : undefined,
      ),
    )
    .orderBy(asc(records.chargeStart), asc(records.billingId), asc(records.sourceId));
}
type Entry = Awaited<ReturnType<typeof ledger>>[number];
async function rates(db: Reader, ws: string, q: Filter, target: Currency) {
  const rows = await db
    .select()
    .from(exchangeRates)
    .where(
      and(
        eq(exchangeRates.workspaceId, ws),
        eq(exchangeRates.target, target),
        gte(exchangeRates.date, q.start),
        lt(exchangeRates.date, q.end),
      ),
    );
  return new Map(rows.map((r) => [rateKey(r.date, r.source, r.target), r.rate]));
}
function summarize(
  rows: Entry[],
  target: Currency,
  fx: Map<string, string>,
  measure: ExplorerQuery['measure'],
) {
  let total = 0n,
    missingRates = 0,
    missingValues = 0;
  const originals = new Map<string, bigint>();
  const usage = new Map<string, bigint>();
  for (const { line } of rows) {
    if (line.unit && line.quantity !== null)
      usage.set(line.unit, (usage.get(line.unit) ?? 0n) + units(line.quantity));
    const value = line[measure];
    if (value === null) {
      missingValues++;
      continue;
    }
    const n = units(value);
    originals.set(line.currency, (originals.get(line.currency) ?? 0n) + n);
    const rate = fx.get(rateKey(line.chargeStart, line.currency, target));
    if (target === line.currency || n === 0n) total += n;
    else if (rate) total += convert(n, rate);
    else missingRates++;
  }
  return {
    total: !rows.length || missingRates || missingValues ? null : amount(total),
    originals: Array.from(originals, ([currency, sum]) => ({ currency, value: amount(sum) })),
    usage: Array.from(usage, ([unit, sum]) => ({ unit, value: amount(sum) })),
    missingRates,
    missingValues,
    estimated: rows.some((r) => r.line.estimated),
    count: rows.length,
  };
}
function group(entry: Entry, q: ExplorerQuery) {
  const { line } = entry;
  switch (q.group) {
    case 'month':
      return line.chargeStart.slice(0, 7);
    case 'day':
      return line.chargeStart;
    case 'provider':
      return entry.provider;
    case 'account':
      return entry.payer;
    case 'tag':
      return Object.hasOwn(line.tags, q.tag!) ? line.tags[q.tag!]! : 'Unallocated';
    default:
      return line[q.group] ?? 'Unallocated';
  }
}
function coverage(payers: PayerRow[], q: Filter, now: Date) {
  if (!payers.length || payers.some((a) => !a.lastSuccess)) return 'missing';
  if (payers.some((a) => ['partial', 'failed', 'superseded'].includes(a.status))) return 'partial';
  if (payers.some((a) => staleBilling(a, now))) return 'stale';
  if (
    payers.some(
      (a) => !a.coverageStart || a.coverageStart > q.start || !a.coverageEnd || a.coverageEnd < q.end,
    )
  )
    return 'incomplete';
  return 'complete';
}
export async function explore(db: Reader, ws: string, q: ExplorerQuery, target: Currency, now = new Date()) {
  const payers = (await listPayers(db, ws)).filter((a) => !q.account || a.id === q.account);
  const entries = await ledger(db, ws, q);
  const fx = await rates(db, ws, q, target);
  const rollup = (rows: Entry[]) => summarize(rows, target, fx, q.measure);
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = group(entry, q);
    const rows = groups.get(key) ?? [];
    rows.push(entry);
    groups.set(key, rows);
  }
  const items = Array.from(groups, ([key, rows]) => ({ key, ...rollup(rows) })).sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  return {
    currency: target,
    coverage: coverage(payers, q, now),
    summary: rollup(entries),
    groups: items.length,
    items: items.slice((q.page - 1) * q.size, q.page * q.size),
  };
}

export async function evaluateBudgets(tx: Transaction, ws: string, now = new Date()) {
  const payers = await listPayers(tx, ws);
  const today = isoDay(now);
  for (const b of await tx.select().from(budgets).where(eq(budgets.workspaceId, ws))) {
    const start = b.start ?? monthStart(today),
      end = b.end ?? monthStart(today, 1);
    const until = [end, shiftDay(today, 1)].sort()[0]!;
    const q: Filter = { start, end: until, ...(b.target ? { [b.scope]: b.target } : {}) };
    const scoped = payers.filter(
      (a) => (!q.account || q.account === a.id) && (!q.provider || q.provider === a.provider),
    );
    const state = coverage(scoped, q, now);
    let reason: string | null = start > today ? 'upcoming' : state === 'complete' ? null : state;
    let spent: string | null = null,
      estimated = false;
    if (!reason) {
      const rows = await ledger(tx, ws, q);
      const result = summarize(rows, b.currency, await rates(tx, ws, q, b.currency), 'billed');
      estimated = result.estimated;
      spent = result.total;
      if (result.missingRates) reason = 'missing exchange rate';
      else if (spent === null) reason = 'no matching charges';
    }
    const value = { workspaceId: ws, budgetId: b.id, start, end, spent };
    await tx.insert(budgetEvaluations).values({ ...value, reason, estimated });
    if (spent !== null)
      for (const threshold of reached(spent, b.limit, b.thresholds)) {
        await tx
          .insert(budgetAlerts)
          .values({ ...value, threshold, id: randomUUID() })
          .onConflictDoNothing();
      }
  }
}
export async function budgetHistory(db: Reader, ws: string, id: string, limit: number) {
  return db
    .select()
    .from(budgetEvaluations)
    .where(and(eq(budgetEvaluations.workspaceId, ws), eq(budgetEvaluations.budgetId, id)))
    .orderBy(desc(budgetEvaluations.id))
    .limit(limit);
}
