import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, CircleAlert, RefreshCw } from 'lucide-react';
import {
  amount,
  chargeKinds,
  groupKeys,
  isoDay,
  monthStart,
  scopeTypes,
  shiftDay,
  units,
  type Currency,
  type WorkspaceRole,
} from '@cloudpilot/shared';
import { apiRequest } from '@/lib/api';
import { finance, type FinanceSection } from './ConsoleShell';
import { Feedback, field, panel, submit } from './ResourceManagement';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface Props {
  workspaceId: string;
  role: WorkspaceRole;
  section: FinanceSection;
  navigate: (page: FinanceSection) => void;
}
interface Payer {
  id: string;
  payer: string;
  currency: Currency;
  status: string;
  refreshHours: number;
  stale: boolean;
  accountIds: string[];
  lastSuccess: string | null;
  nextAt: string;
}
interface Accounts {
  items: Payer[];
  currency: Currency;
  infrastructure: { id: string; name: string }[];
}
interface Rollup {
  total: string | null;
  estimated: boolean;
  count: number;
  missingRates: number;
  missingValues: number;
  originals: { currency: string; value: string }[];
  usage: { unit: string; value: string }[];
}
interface Result {
  summary: Rollup;
  items: (Rollup & { key: string })[];
  groups: number;
  coverage: string;
  currency: string;
}
interface Run {
  id: string;
  billingId: string;
  trigger: string;
  status: string;
  error: string | null;
  pages: number;
  createdAt: string;
}
interface Budget {
  id: string;
  name: string;
  currency: Currency;
  limit: string;
  scope: string;
  target: string | null;
  thresholds: number[];
  latest: {
    spent: string | null;
    reason: string | null;
    start: string;
    end: string;
    estimated: boolean;
  } | null;
}
interface Alert {
  id: string;
  budgetId: string;
  threshold: number;
  spent: string;
  readAt: string | null;
  start: string;
}
interface BudgetList {
  items: Budget[];
  alerts: Alert[];
  unread: number;
}
const muted = 'text-xs text-muted-foreground';
const grid = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4';
const absolute = (v: bigint) => (v < 0n ? -v : v);
function money(n: string | null | undefined, c: string) {
  if (n == null) return 'Unavailable';
  const [whole, frac = ''] = amount(units(n)).split('.');
  return c + ' ' + whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + frac.padEnd(2, '0');
}
const dateTime = (value: string | null) => (value ? new Date(value).toLocaleString() : 'Never');
function useData<T>(url: string, refresh = 15000) {
  return useQuery({
    queryKey: ['finance', url],
    queryFn: () => apiRequest<T>(url),
    refetchInterval: refresh,
    retry: false,
  });
}
function useChange(base: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) => submit(base + path, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['finance'] }),
  });
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium">
      {label}
      {children}
    </label>
  );
}
function Select({
  label,
  name,
  options,
  initial,
}: {
  label: string;
  name: string;
  options: readonly string[];
  initial?: string;
}) {
  return (
    <Field label={label}>
      <select className={field} name={name} defaultValue={initial}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </Field>
  );
}
function Info({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-border bg-secondary p-3 text-sm"
    >
      <CircleAlert size={17} className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <table className="w-full text-left text-sm tabular-nums">
        <thead className="bg-secondary text-xs font-medium text-muted-foreground">
          <tr>
            {headers.map((h) => (
              <th key={h} className="whitespace-nowrap px-4 py-3">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:px-4 [&_td]:py-3 [&_tr]:border-t [&_tr]:border-border">{children}</tbody>
      </table>
    </div>
  );
}
function Originals({ data }: { data: Rollup }) {
  return <>{data.originals.map((o) => money(o.value, o.currency)).join(' · ') || 'Unavailable'}</>;
}
function Summary({ title, result }: { title: string; result?: Result }) {
  const r = result?.summary;
  return (
    <div className={panel + ' space-y-2'}>
      <div className="text-muted-foreground">{title}</div>
      <p className="break-words text-2xl font-semibold tabular-nums tracking-tight">
        {result ? money(r?.total, result.currency) : '…'}
      </p>
      {r && (
        <p className={muted}>
          {r.count ? (r.estimated ? 'Includes estimates' : 'Actual charges') : 'No charges available'} ·{' '}
          {result?.coverage}
        </p>
      )}
      {r && !r.total && r.count > 0 && (
        <p className="text-xs">
          Source <Originals data={r} />
        </p>
      )}
    </div>
  );
}
function Status({ data }: { data: Result }) {
  const { summary } = data;
  if (summary.missingRates)
    return (
      <Info>
        Historical rates are missing for {summary.missingRates} charges. Source amounts are shown separately.
      </Info>
    );
  if (summary.missingValues)
    return (
      <Info>
        {summary.missingValues} charges lack the selected cost measure. Source values include reported lines
        only.
      </Info>
    );
  if (data.coverage !== 'complete')
    return <Info>Coverage is {data.coverage}. Figures reflect the last published data in this range.</Info>;
  if (!summary.count) return <Info>No matching charges in this period.</Info>;
  return null;
}
function Trend({ result }: { result: Result }) {
  const points = result.items.filter((x) => x.total !== null);
  const max = points.reduce((m, x) => (absolute(units(x.total!)) > m ? absolute(units(x.total!)) : m), 1n);
  const negative = points.some((x) => units(x.total!) < 0n);
  if (!points.length || points.length !== result.items.length) return null;
  const baseline = negative ? 50 : 100;
  return (
    <section className={panel + ' space-y-3'}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Daily billed cost</h2>
        <span className={muted}>Largest daily amount {money(amount(max), result.currency)} · UTC</span>
      </div>
      <div
        role="img"
        aria-label="Daily costs with individual values in tooltips"
        className="flex h-40 items-end gap-1 border-b border-border bg-[linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-[length:100%_25%]"
      >
        {points.map((x) => {
          const n = units(x.total!);
          const height = Number((absolute(n) * BigInt(baseline) * 100n) / max) / 100;
          const label = x.key + ' · ' + money(x.total, result.currency);
          return (
            <div key={x.key} className="group relative h-full min-w-0 flex-1" title={label}>
              <span
                className="absolute inset-x-0 rounded-t-sm bg-primary/80 group-hover:bg-primary"
                style={{
                  height: height + '%',
                  bottom: (n < 0n ? 100 - baseline - height : 100 - baseline) + '%',
                }}
              />
              <span className="sr-only">{label}</span>
            </div>
          );
        })}
      </div>
      <div className={'flex justify-between ' + muted}>
        <span>{points[0]?.key}</span>
        <span>{points.at(-1)?.key}</span>
      </div>
    </section>
  );
}
function Overview({
  base,
  accounts,
  navigate,
}: {
  base: string;
  accounts: Accounts;
  navigate: Props['navigate'];
}) {
  const today = isoDay(),
    previous = monthStart(today, -1),
    current = monthStart(today),
    tomorrow = shiftDay(today, 1);
  const [account, setAccount] = useState('');
  const params = '&size=100' + (account ? '&account=' + account : '');
  const get = (start: string, end: string, group: string) =>
    base + '/costs?start=' + start + '&end=' + end + '&group=' + group + params;
  const now = useData<Result>(get(current, tomorrow, 'service'));
  const last = useData<Result>(get(previous, current, 'month'));
  const trend = useData<Result>(get(shiftDay(today, -29), tomorrow, 'day'));
  const budgets = useData<BudgetList>(base + '/budgets');
  const unread = budgets.data?.unread;
  const services =
    now.data?.items
      .filter((x) => x.total !== null)
      .sort((a, b) => (units(a.total!) < units(b.total!) ? 1 : -1)) ?? [];
  const max = services.reduce((n, x) => (absolute(units(x.total!)) > n ? absolute(units(x.total!)) : n), 1n);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <CalendarDays size={16} /> {current} — {today} UTC
        </div>
        <select
          className={field}
          aria-label="Filter billing account"
          value={account}
          onChange={(e) => setAccount(e.target.value)}
        >
          <option value="">All billing accounts</option>
          {accounts.items.map((a) => (
            <option key={a.id} value={a.id}>
              {a.payer}
            </option>
          ))}
        </select>
      </div>
      <Feedback error={now.error ?? last.error ?? trend.error ?? budgets.error} />
      {now.data && <Status data={now.data} />}
      <div className="grid gap-3 lg:grid-cols-3">
        <Summary title="Month to date" result={now.data} />
        <Summary title="Previous month" result={last.data} />
        <div className={panel + ' space-y-2'}>
          <p className="text-muted-foreground">Workspace budget alerts</p>
          <p className="text-2xl font-semibold">{unread ?? '…'} unread</p>
          <button
            className="flex items-center gap-1 text-xs text-primary"
            onClick={() => navigate('budgets')}
          >
            Review budgets <ArrowRight size={14} />
          </button>
        </div>
      </div>
      {trend.data && (
        <>
          <Status data={trend.data} />
          <Trend result={trend.data} />
        </>
      )}
      <div className={panel + ' space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Billed cost by service</h2>
          <Button size="sm" variant="outline" onClick={() => navigate('costs')}>
            Explore charges <ArrowRight />
          </Button>
        </div>
        {services.map((x) => (
          <div key={x.key} className="grid grid-cols-[6rem_1fr_auto] items-center gap-3 text-xs">
            <span>{x.key}</span>
            <div className="h-2 rounded bg-secondary">
              <div
                className={'h-full rounded ' + (units(x.total!) < 0n ? 'bg-slate-500' : 'bg-primary')}
                style={{ width: Number((absolute(units(x.total!)) * 10000n) / max) / 100 + '%' }}
              />
            </div>
            <span className="tabular-nums">{money(x.total, now.data?.currency ?? accounts.currency)}</span>
          </div>
        ))}
        {!services.length && <p className={muted}>No reportable service totals yet.</p>}
      </div>
    </>
  );
}

function Explorer({ base, accounts, usage }: { base: string; accounts: Accounts; usage: boolean }) {
  const [params, setParams] = useState<Record<string, string>>({
    start: monthStart(isoDay()),
    end: shiftDay(isoDay(), 1),
    group: 'service',
    measure: 'billed',
  });
  const [page, setPage] = useState(1);
  const query = useData<Result>(
    base + '/costs?' + new URLSearchParams({ ...params, page: String(page), size: '12' }),
  );
  const data = query.data;
  const [group, setGroup] = useState('service');
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const end = shiftDay(values.until!, 1);
    delete values.until;
    setParams({ ...Object.fromEntries(Object.entries(values).filter(([, value]) => value)), end });
    setPage(1);
  }
  return (
    <>
      {usage && (
        <Info>
          Quantities are separated by unit. Applied credits appear as signed charges. Credit balances, expiry
          and free-tier allowances are unavailable.
        </Info>
      )}
      <form onSubmit={apply} className={panel + ' space-y-3'}>
        <div className={grid}>
          <Field label="From">
            <Input type="date" name="start" defaultValue={params.start} required />
          </Field>
          <Field label="Through">
            <Input type="date" name="until" defaultValue={isoDay()} required />
          </Field>
          <Field label="Billing account">
            <select name="account" className={field}>
              <option value="">All payers</option>
              {accounts.items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.payer}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Group by">
            <select name="group" className={field} value={group} onChange={(e) => setGroup(e.target.value)}>
              {groupKeys.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </Field>
          {group === 'tag' && (
            <Field label="Tag key">
              <Input name="tag" required />
            </Field>
          )}
          <Select label="Cost measure" name="measure" options={['billed', 'effective', 'list']} />
          <Field label="Charge type">
            <select className={field} name="category">
              <option value="">All types</option>
              {chargeKinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </Field>
          <Field label="Charge status">
            <select className={field} name="state">
              <option value="">Actual and estimated</option>
              <option value="actual">Actual</option>
              <option value="estimated">Estimated</option>
            </select>
          </Field>
          <Button type="submit" className="self-end">
            Apply filters
          </Button>
        </div>
        <details>
          <summary className="cursor-pointer text-xs text-primary">More filters</summary>
          <div className={grid + ' mt-3'}>
            {['service', 'region', 'project', 'environment', 'resource'].map((k) => (
              <Field key={k} label={k}>
                <Input name={k} />
              </Field>
            ))}
          </div>
        </details>
      </form>
      <Feedback error={query.error} />
      {data && (
        <>
          <Status data={data} />
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className={muted}>
                {params.measure} · {data.summary.count} charges
              </p>
              <p className="text-2xl font-semibold tabular-nums">
                {money(data.summary.total, data.currency)}
              </p>
            </div>
            <span className={muted}>
              {data.groups} groups · {data.coverage} coverage
            </span>
          </div>
          <Table headers={[params.group!, 'Source', 'Reporting', 'Consumption', 'Status']}>
            {data.items.map((x) => (
              <tr key={x.key}>
                <td className="font-medium">{x.key}</td>
                <td>
                  <Originals data={x} />
                </td>
                <td>{money(x.total, data.currency)}</td>
                <td>{x.usage.map((u) => u.value + ' ' + u.unit).join(' · ') || '—'}</td>
                <td>{x.estimated ? 'Includes estimates' : 'Actual'}</td>
              </tr>
            ))}
          </Table>
          <div className="flex items-center justify-end gap-3">
            <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <span className={muted}>Page {page}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={page * 12 >= data.groups}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </>
      )}
    </>
  );
}

interface Screen {
  base: string;
  accounts: Accounts;
  canManage: boolean;
}
function PayerForm({ base, accounts, payer }: { base: string; accounts: Accounts; payer?: Payer }) {
  const change = useChange(base);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      values = new FormData(form);
    const data = { refreshHours: Number(values.get('hours')), accountIds: values.getAll('accounts') };
    change.mutate(
      payer
        ? { path: '/accounts/' + payer.id + '/mappings', data }
        : {
            path: '/accounts',
            data: { ...data, provider: 'mock', payer: values.get('payer'), currency: values.get('currency') },
          },
      {
        onSuccess: () => {
          if (!payer) form.reset();
        },
      },
    );
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {!payer && (
          <>
            <Field label="Mock payer ID">
              <Input
                name="payer"
                placeholder="sandbox-team"
                required
                pattern={'[a-z0-9][a-z0-9\\-]{2,39}'}
                maxLength={40}
              />
            </Field>
            <Select label="Source currency" name="currency" options={['USD', 'INR']} />
          </>
        )}
        <Field label="Refresh interval (hours)">
          <Input
            type="number"
            min={12}
            max={24}
            required
            name="hours"
            defaultValue={payer?.refreshHours ?? 24}
          />
        </Field>
      </div>
      {!!accounts.infrastructure.length && (
        <fieldset className="flex flex-wrap gap-3">
          <legend className={muted + ' mb-2'}>Mapped infrastructure accounts</legend>
          {accounts.infrastructure.map((a) => (
            <label key={a.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="accounts"
                value={a.id}
                defaultChecked={payer?.accountIds.includes(a.id)}
                disabled={accounts.items.some((p) => p.id !== payer?.id && p.accountIds.includes(a.id))}
              />
              {a.name}
            </label>
          ))}
        </fieldset>
      )}
      <Button type="submit" disabled={change.isPending}>
        {payer ? 'Save mappings' : 'Add billing account'}
      </Button>
      <Feedback error={change.error} />
      {change.isSuccess && (
        <p role="status" className={muted}>
          {payer ? 'Mapping saved.' : 'Account added. Initial sync queued.'}
        </p>
      )}
    </form>
  );
}
function Payers({ base, accounts, canManage }: Screen) {
  const runs = useData<{ items: Run[] }>(base + '/runs', 5000);
  const change = useChange(base);
  return (
    <>
      {canManage && (
        <div className={panel + ' space-y-3'}>
          <h2 className="font-semibold">Connect a mock payer</h2>
          <p className="text-muted-foreground">
            One payer can cover several Mock Cloud accounts. Use a unique ID of 3–40 lowercase letters, digits
            or hyphens. No token is needed.
          </p>
          <PayerForm base={base} accounts={accounts} />
        </div>
      )}
      {accounts.items.map((a) => (
        <section key={a.id} className={panel + ' space-y-3'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">
                {a.payer} · {a.currency}
              </h2>
              <p className={muted}>
                {a.status}
                {a.stale && a.lastSuccess ? ' · stale' : ''} · {a.accountIds.length} mapped · Every{' '}
                {a.refreshHours}h
              </p>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                disabled={change.isPending || ['queued', 'running'].includes(a.status)}
                onClick={() => change.mutate({ path: '/accounts/' + a.id + '/sync', data: {} })}
              >
                <RefreshCw />
                Sync now
              </Button>
            )}
          </div>
          <div className={muted}>
            Last successful sync · {dateTime(a.lastSuccess)} · Next scan · {dateTime(a.nextAt)}
          </div>
          {canManage && (
            <details>
              <summary className="mb-3 cursor-pointer text-primary">Edit mapping and schedule</summary>
              <PayerForm base={base} accounts={accounts} payer={a} />
            </details>
          )}
        </section>
      ))}
      <Feedback error={change.error ?? runs.error} />
      {!!runs.data?.items.length && (
        <Table headers={['Payer', 'Requested', 'Trigger', 'Pages', 'Status']}>
          {runs.data.items.map((r) => (
            <tr key={r.id}>
              <td>{accounts.items.find((a) => a.id === r.billingId)?.payer}</td>
              <td>{dateTime(r.createdAt)}</td>
              <td>{r.trigger}</td>
              <td>{r.pages}</td>
              <td>
                {r.status} {r.error}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {canManage && (
        <details className={panel}>
          <summary className="cursor-pointer font-medium">Reporting currency and historical rates</summary>
          <form
            className="my-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate({ path: '/settings', data: Object.fromEntries(new FormData(e.currentTarget)) });
            }}
          >
            <Select
              label="Reporting currency"
              name="currency"
              options={['USD', 'INR']}
              initial={accounts.currency}
            />
            <Button type="submit" disabled={change.isPending}>
              Save currency
            </Button>
          </form>
          <p className={muted}>
            Enter a documented rate for an exact UTC charge date. Each rate is permanent for that day and
            direction.
          </p>
          <form
            className="mt-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate({ path: '/rates', data: Object.fromEntries(new FormData(e.currentTarget)) });
            }}
          >
            <Field label="Rate date">
              <Input type="date" max={isoDay()} name="date" required />
            </Field>
            <Select label="Source" name="source" options={['USD', 'INR']} />
            <Select label="Target" name="target" options={['INR', 'USD']} />
            <Field label="Rate">
              <Input name="rate" inputMode="decimal" required />
            </Field>
            <Field label="Rate source">
              <Input name="provenance" required maxLength={80} />
            </Field>
            <Button type="submit" disabled={change.isPending}>
              Record rate
            </Button>
          </form>
          {change.isSuccess &&
            change.variables.path !== '/accounts' &&
            !change.variables.path.endsWith('/sync') && <p className="mt-3 text-xs">Saved.</p>}
        </details>
      )}
    </>
  );
}
function Budgets({ base, accounts, canManage }: Screen) {
  const list = useData<BudgetList>(base + '/budgets', 5000);
  const change = useChange(base);
  const [scope, setScope] = useState('workspace');
  const [custom, setCustom] = useState(false);
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      values = new FormData(form);
    const data = {
      name: values.get('name'),
      limit: values.get('limit'),
      currency: values.get('currency'),
      scope,
      target: scope === 'provider' ? 'mock' : values.get('target'),
      start: values.get('start'),
      end: custom ? shiftDay(String(values.get('until')), 1) : null,
      thresholds: String(values.get('thresholds')).split(',').map(Number),
    };
    change.mutate(
      { path: '/budgets', data },
      {
        onSuccess: () => {
          form.reset();
          setCustom(false);
          setScope('workspace');
        },
      },
    );
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Advisory thresholds use net billed cost, including reported estimates. Alerts stay in this workspace.
      </p>
      {canManage && (
        <form className={panel + ' space-y-3'} onSubmit={create}>
          <h2 className="font-semibold">New budget</h2>
          <div className={grid}>
            <Field label="Budget name">
              <Input name="name" required maxLength={64} />
            </Field>
            <Field label="Spending limit">
              <Input name="limit" inputMode="decimal" required />
            </Field>
            <Select label="Currency" name="currency" initial={accounts.currency} options={['USD', 'INR']} />
            <Field label="Thresholds (%)">
              <Input name="thresholds" required defaultValue="50, 75, 90, 100" />
            </Field>
            <Field label="Budget scope">
              <select className={field} value={scope} onChange={(e) => setScope(e.target.value)}>
                {scopeTypes.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            {scope === 'account' && (
              <Field label="Payer">
                <select name="target" className={field} required>
                  {accounts.items.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.payer}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {['service', 'environment', 'project'].includes(scope) && (
              <Field label={'Exact ' + scope}>
                <Input name="target" required />
              </Field>
            )}
            <Field label="Period">
              <select
                className={field}
                value={custom ? 'custom' : 'monthly'}
                onChange={(e) => setCustom(e.target.value === 'custom')}
              >
                <option value="monthly">Calendar month</option>
                <option value="custom">Custom dates</option>
              </select>
            </Field>
            {custom && (
              <>
                <Field label="Start date">
                  <Input type="date" name="start" required />
                </Field>
                <Field label="Through date">
                  <Input type="date" name="until" required />
                </Field>
              </>
            )}
          </div>
          <Button type="submit" disabled={change.isPending}>
            Create budget
          </Button>
        </form>
      )}
      <Feedback error={list.error ?? change.error} />
      {list.data?.items.map((b) => {
        const value = b.latest?.spent;
        const pct = value ? (units(value) * 100n) / units(b.limit) : null;
        return (
          <section key={b.id} className={panel + ' space-y-2'}>
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-semibold">{b.name}</h2>
              <span>
                {money(value, b.currency)} / {money(b.limit, b.currency)}
              </span>
            </div>
            {pct !== null && (
              <div className="h-2 rounded bg-secondary">
                <div
                  className="h-full rounded bg-primary"
                  style={{ width: Number(pct < 0n ? 0n : pct > 100n ? 100n : pct) + '%' }}
                />
              </div>
            )}
            <p className={muted}>
              {b.scope} {accounts.items.find((a) => a.id === b.target)?.payer ?? b.target} · {b.latest?.start}{' '}
              — {b.latest && shiftDay(b.latest.end, -1)} · {b.latest?.reason ?? String(pct) + '% used'}
              {b.latest?.estimated ? ' · Includes estimates' : ''}
            </p>
          </section>
        );
      })}
      <section className={panel + ' space-y-3'}>
        <h2 className="font-semibold">Budget alerts</h2>
        {list.data?.alerts.length === 0 && <p className={muted}>No alerts recorded.</p>}
        {list.data?.alerts.map((a) => {
          const b = list.data.items.find((x) => x.id === a.budgetId);
          return (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
            >
              <span>
                {b?.name} reached {a.threshold}% · {money(a.spent, b?.currency ?? '')} · {a.start}
              </span>
              {a.readAt ? (
                <span className={muted}>Read</span>
              ) : canManage ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => change.mutate({ path: '/alerts/' + a.id + '/read', data: {} })}
                >
                  Mark read
                </Button>
              ) : (
                <span className={muted}>Unread</span>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

export default function FinOps({ workspaceId, role, section, navigate }: Props) {
  const base = '/api/workspaces/' + encodeURIComponent(workspaceId) + '/finops';
  const query = useData<Accounts>(base + '/accounts', 4000);
  const accounts = query.data;
  const canManage = role === 'admin' || role === 'owner';
  const props = accounts ? { base, accounts, canManage } : null;
  return (
    <div className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{finance[section]}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Mock Cloud simulation{accounts ? ' · Reporting in ' + accounts.currency : ''}
          </p>
        </div>
        {section !== 'payers' && (
          <Button variant="outline" onClick={() => navigate('payers')}>
            Manage billing accounts
          </Button>
        )}
      </header>
      {query.isPending && <p>Loading billing accounts…</p>}
      {query.error && (
        <Info>Unable to load billing data. Check migration 0003 and workspace permissions.</Info>
      )}
      {accounts &&
        props &&
        (section === 'payers' ? (
          <Payers {...props} />
        ) : (
          <>
            {!accounts.items.length ? (
              <Info>
                No billing accounts connected.{' '}
                {canManage
                  ? 'Add a mock payer to synchronize its charges.'
                  : 'Ask a workspace admin to add a payer.'}
              </Info>
            ) : (
              accounts.items.some(
                (a) => !a.lastSuccess || a.stale || ['partial', 'failed', 'superseded'].includes(a.status),
              ) && (
                <Info>
                  {accounts.items
                    .filter(
                      (a) =>
                        !a.lastSuccess || a.stale || ['partial', 'failed', 'superseded'].includes(a.status),
                    )
                    .map((a) => a.payer + ' · ' + a.status + (a.lastSuccess && a.stale ? ' · stale' : ''))
                    .join(', ')}
                  . Review sync history under Billing Accounts.
                </Info>
              )
            )}
            {section === 'finops' && !!accounts.items.length && (
              <Overview base={base} accounts={accounts} navigate={navigate} />
            )}
            {section === 'budgets' && <Budgets {...props} />}
            {(section === 'costs' || section === 'usage') && (
              <Explorer base={base} accounts={accounts} usage={section === 'usage'} />
            )}
          </>
        ))}
    </div>
  );
}
