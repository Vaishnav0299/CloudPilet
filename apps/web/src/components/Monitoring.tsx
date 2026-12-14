import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Activity, ArrowRight, RefreshCw } from 'lucide-react';
import {
  metricKeys,
  metrics,
  scenarios,
  ruleKinds,
  hasPermission,
  type RuleKind,
  type MetricKey,
  type Observation,
  type WorkspaceRole,
} from '@cloudpilot/shared';
import { apiRequest } from '@/lib/api';
import { monitoring, type MonitoringSection } from './ConsoleShell';
import { Feedback, field, panel, submit } from './ResourceManagement';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface Props {
  workspaceId: string;
  role: WorkspaceRole;
  section: MonitoringSection;
  navigate: (s: MonitoringSection) => void;
}
interface Monitor {
  id: string;
  label: string;
  account: string | null;
  accountId: string | null;
  kind: 'mock' | 'http';
  scenario: string;
  resourceId: string | null;
  status: string;
  enabled: boolean;
  interval: number;
  failures: number;
  maintenance: string | null;
  expected: number | null;
  timeout: number | null;
  lastSample: string | null;
  runState: string | null;
  sample: Observation | null;
  fixture: boolean;
}
interface Inventory {
  id: string;
  name: string;
  account: string;
  accountId: string;
  kind: string;
  provider: string;
  status: string;
  resourceStatus: string;
}
interface Summary {
  items: Monitor[];
  resources: Inventory[];
  origins: string[];
  rules: {
    rule: { id: string; targetId: string; kind: RuleKind; threshold: number; consecutive: number };
    instance: { state: string; updatedAt: string } | null;
  }[];
  notifications: { id: string; ruleId: string; event: string; createdAt: string; readAt: string | null }[];
}
interface Point {
  id: string;
  at: string;
  sample: Observation | null;
  state: string;
  latency: number | null;
  code: number | null;
  recovered: boolean;
}
const titles: Record<RuleKind, string> = {
  cpu: 'High CPU',
  memory: 'High memory',
  disk: 'High disk utilization',
  endpoint: 'Endpoint unavailable',
  missing: 'Missing telemetry',
  worker_failure: 'Worker failure',
  queue_backlog: 'Queue backlog',
};
const muted = 'text-xs text-muted-foreground';
const grid = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4';
const label = 'grid min-w-0 gap-1.5 text-xs font-medium';
const row = 'flex flex-wrap items-center justify-between gap-3';
const time = (value: string | number) => new Date(value).toLocaleString();
const date = (t: Monitor) => (t.lastSample ? 'Last sample ' + time(t.lastSample) : 'No samples yet');
const source = (t: Monitor) =>
  t.kind === 'mock'
    ? 'Simulated · Mock Cloud · ' + t.account
    : t.fixture
      ? 'Simulated HTTP fixture'
      : 'HTTP check';
const value = (sample: Observation | null, k: MetricKey) => {
  const n = sample?.values[k];
  return n == null ? 'No data' : n.toLocaleString() + (k === 'network' ? ' ' : '') + metrics[k].unit;
};
function Status({ state }: { state: string }) {
  const ok = ['healthy', 'resolved', 'recovery', 'collected'].includes(state);
  const bad = ['unavailable', 'firing', 'disconnected', 'denied', 'failed'].includes(state);
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ' +
        (ok
          ? 'text-emerald-700 dark:text-emerald-300'
          : bad
            ? 'text-[var(--status-danger-fg)]'
            : 'text-muted-foreground')
      }
    >
      <span className="size-1.5 rounded-full bg-current" />
      {state === 'denied' ? 'Permission denied' : state === 'missing' ? 'Missing data' : state}
    </span>
  );
}
function Interval({ initial = 300 }: { initial?: number }) {
  return (
    <label className={label}>
      Interval (seconds)
      <Input name="interval" type="number" min="60" max="3600" defaultValue={initial} required />
    </label>
  );
}
function Scenario({ initial = 'normal' }: { initial?: string }) {
  return (
    <label className={label}>
      Mock scenario
      <select className={field} name="scenario" defaultValue={initial}>
        {scenarios.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
    </label>
  );
}
function Expected({ initial = 200 }: { initial?: number }) {
  return (
    <label className={label}>
      Expected HTTP status
      <Input name="expected" type="number" min="200" max="599" defaultValue={initial} required />
    </label>
  );
}
function History({ base, target, hours }: { base: string; target: Monitor; hours: string }) {
  const http = target.kind === 'http';
  const [metric, setMetric] = useState<MetricKey>(http ? 'availability' : 'cpu');
  const history = useQuery({
    queryKey: [base, 'history', target.id, hours],
    queryFn: () =>
      apiRequest<{ items: Point[] }>(
        base + '/targets/' + target.id + '/series?hours=' + hours + '&limit=240',
      ),
    refetchInterval: 4000,
  });
  const points = history.data?.items ?? [];
  const max =
    metric === 'network' ? Math.max(1, ...points.flatMap((p) => p.sample?.values.network ?? [])) : 100;
  return (
    <section className={panel + ' space-y-4'}>
      <div className={row}>
        <div>
          <h2 className="font-semibold">Collection history</h2>
          <p className={muted}>Up to 240 runs within the selected period · {source(target)}</p>
        </div>
        {!http && (
          <label className={label}>
            Metric
            <select className={field} value={metric} onChange={(e) => setMetric(e.target.value as MetricKey)}>
              {metricKeys.map((k) => (
                <option key={k} value={k}>
                  {metrics[k].name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <Feedback error={history.error} />
      {!points.length ? (
        <p>{history.isPending ? 'Loading history…' : 'No runs in this time range.'}</p>
      ) : (
        <>
          <div
            role="img"
            aria-label={metrics[metric].name + ' by collection, oldest first'}
            className="flex h-28 items-end justify-around gap-px border-b bg-secondary/30 px-2"
          >
            {points.map((p) => {
              const n = p.sample?.values[metric];
              return (
                <div
                  key={p.id}
                  className="flex h-full max-w-12 flex-1 items-end"
                  title={time(p.at) + ' · ' + value(p.sample, metric)}
                >
                  {n == null ? (
                    <span className="w-full self-center text-center text-muted-foreground">–</span>
                  ) : (
                    <div
                      className="min-h-px w-full rounded-t-sm bg-primary"
                      style={{ height: (n / max) * 100 + '%' }}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full whitespace-nowrap text-left text-xs tabular-nums">
              <thead>
                <tr>
                  {[
                    'Run started',
                    'State',
                    metrics[metric].name,
                    ...(http ? ['HTTP', 'Latency'] : []),
                    'Health',
                  ].map((k) => (
                    <th className="p-2" key={k}>
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...points].reverse().map((p) => (
                  <tr className="border-t" key={p.id}>
                    <td className="p-2">{time(p.at)}</td>
                    <td className="p-2">{p.state}</td>
                    <td className="p-2">{value(p.sample, metric)}</td>
                    {http && (
                      <>
                        <td className="p-2">{p.code ?? 'No response'}</td>
                        <td className="p-2">{p.latency == null ? 'No data' : p.latency + ' ms'}</td>
                      </>
                    )}
                    <td className="p-2">{p.recovered ? 'Recovered' : (p.sample?.health ?? 'Unknown')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
function resourceState(r: Inventory) {
  if (r.provider !== 'mock' || r.kind !== 'compute_instance') return 'Unsupported';
  if (r.status === 'permission_denied') return 'Permission denied';
  if (r.status !== 'connected' || r.resourceStatus === 'deleted_upstream') return 'Disconnected';
  return 'Available';
}
const supported = (kind: RuleKind, http: boolean) =>
  http ? !['cpu', 'memory', 'disk'].includes(kind) : kind !== 'endpoint';
const needsThreshold = (kind: RuleKind) => ['cpu', 'memory', 'disk', 'queue_backlog'].includes(kind);
export default function Monitoring({ workspaceId, role, section, navigate }: Props) {
  const base = '/api/workspaces/' + encodeURIComponent(workspaceId) + '/monitoring';
  const client = useQueryClient();
  const summary = useQuery({
    queryKey: [base, 'summary'],
    queryFn: () => apiRequest<Summary>(base + '/summary'),
    refetchInterval: 3000,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: ({ path, data }: { path: string; data: unknown }) => submit(base + '/' + path, data),
    onSuccess: () => client.invalidateQueries({ queryKey: [base] }),
  });
  const send = (path: string, data: unknown = {}) => mutation.mutate({ path, data });
  const form = (save: (d: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save(new FormData(e.currentTarget));
  };
  const [provider, setProvider] = useState(''),
    [account, setAccount] = useState(''),
    [selected, setSelected] = useState(''),
    [hours, setHours] = useState('24');
  const [kind, setKind] = useState<RuleKind>('cpu');
  const manage = hasPermission(role, 'monitor:manage'),
    refresh = hasPermission(role, 'monitor:refresh');
  const busy = mutation.isPending;
  const http = section === 'uptime',
    overview = section === 'monitoring',
    metricsPage = section === 'measurements',
    resourcePage = section === 'monitored';
  const title = <h1 className="text-xl font-semibold tracking-tight">{monitoring[section]}</h1>;
  if (summary.isError)
    return (
      <div className="space-y-3">
        {title}
        <Feedback error={summary.error} />
      </div>
    );
  if (!summary.data) return <p>Loading monitoring data…</p>;
  const { items, resources, origins, rules, notifications } = summary.data;
  const inventory = resources.filter(
    (r) => (!provider || r.provider === provider) && (!account || r.accountId === account),
  );
  const options = items.filter((t) =>
    http
      ? t.kind === 'http'
      : metricsPage || resourcePage
        ? t.kind === 'mock' && (!account || t.accountId === account) && (!provider || provider === 'mock')
        : true,
  );
  const target = options.find((t) => t.id === selected) ?? options[0];
  const choices = inventory.filter(
    (r) => resourceState(r) === 'Available' && !items.some((t) => t.resourceId === r.id),
  );
  const destinations = origins.filter(
    (origin) => !items.some((t) => t.label === origin && t.kind === 'http'),
  );
  const ruleKind = target && supported(kind, target.kind === 'http') ? kind : 'endpoint';
  const live = rules.filter((r) => r.instance?.state === 'firing').length;
  const targetName = (id: string) => items.find((t) => t.id === id)?.label ?? 'Unknown target';
  const selectTarget = (
    <label className={label}>
      {http ? 'Endpoint' : section === 'rules' ? 'Target' : 'Resource'}
      <select
        disabled={!options.length}
        className={field}
        value={target?.id ?? ''}
        onChange={(e) => setSelected(e.target.value)}
      >
        {!options.length && <option value="">No monitors</option>}
        {options.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
            {t.account ? ' · ' + t.account : ''}
          </option>
        ))}
      </select>
    </label>
  );
  const collect = (t: Monitor) =>
    refresh && (
      <Button
        variant="outline"
        size="sm"
        disabled={busy || !t.enabled || ['queued', 'running'].includes(t.runState ?? '')}
        onClick={() => send('targets/' + t.id + '/collect')}
      >
        <RefreshCw className="size-3.5" />
        Collect now
      </Button>
    );
  const card = (t: Monitor) => (
    <article key={t.id} className={panel + ' space-y-4'}>
      <div className={row}>
        <div className="min-w-0">
          <p className={muted}>{source(t)}</p>
          <h2 className="break-all text-base font-semibold">{t.label}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <Status state={t.status === 'collected' ? (t.sample?.health ?? 'unknown') : t.status} />
          {collect(t)}
        </div>
      </div>
      {t.kind === 'mock' ? (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {metricKeys.map((k) => (
            <div key={k}>
              <dt className={muted}>{metrics[k].name}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{value(t.sample, k)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>
          Availability {value(t.sample, 'availability')} · {t.failures} consecutive failures · Expected{' '}
          {t.expected} · Timeout {t.timeout} ms
        </p>
      )}
      <p className={muted}>
        {date(t)} · Every {t.interval}s · Latest run {t.runState ?? 'awaiting first run'}
        {t.maintenance ? ' · Maintenance until ' + time(t.maintenance) : ''}
      </p>
    </article>
  );
  return (
    <div className="space-y-5">
      <div className={row}>
        <div>
          {title}
          <p className="mt-1 text-sm text-muted-foreground">
            Mock Cloud data is simulated. Checks and alerts never change resources.
          </p>
        </div>
        {overview && (
          <Button variant="outline" onClick={() => navigate('monitored')}>
            Monitor a resource <ArrowRight className="size-4" />
          </Button>
        )}
      </div>
      <Feedback error={mutation.error} />
      {mutation.isSuccess && (
        <p role="status" className={muted}>
          Request accepted
        </p>
      )}
      {overview && (
        <>
          <div className={grid}>
            {[
              ['Monitors', items.length],
              ['Healthy', items.filter((t) => t.sample?.health === 'healthy').length],
              ['Missing or stale', items.filter((t) => ['missing', 'stale'].includes(t.status)).length],
              ['Firing alerts', live],
            ].map(([name, n]) => (
              <div key={name} className={panel}>
                <div className={row}>
                  <span className={muted}>{name}</span>
                  <Activity className="size-4 text-muted-foreground" />
                </div>
                <p className="mt-2 text-2xl font-semibold">{n}</p>
              </div>
            ))}
          </div>
          {items.map(card)}
          {!items.length && (
            <p className={panel}>
              No monitors yet. Sync a Mock Cloud account and select a compute instance in Resource Monitoring,
              or set up an approved endpoint in Uptime.
            </p>
          )}
        </>
      )}
      {(resourcePage || metricsPage || http) && (
        <>
          <div className={grid}>
            {!http && (
              <>
                <label className={label}>
                  Provider
                  <select
                    className={field}
                    value={provider}
                    onChange={(e) => {
                      setProvider(e.target.value);
                      setAccount('');
                      setSelected('');
                    }}
                  >
                    <option value="">All providers</option>
                    {[...new Set(resources.map((r) => r.provider))].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Account
                  <select
                    className={field}
                    value={account}
                    onChange={(e) => {
                      setAccount(e.target.value);
                      setSelected('');
                    }}
                  >
                    <option value="">All accounts</option>
                    {[
                      ...new Map(
                        resources
                          .filter((r) => !provider || r.provider === provider)
                          .map((r) => [r.accountId, r.account]),
                      ),
                    ].map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {selectTarget}
            <label className={label}>
              Time range
              <select className={field} value={hours} onChange={(e) => setHours(e.target.value)}>
                {[1, 6, 24, 72, 168].map((n) => (
                  <option key={n} value={n}>
                    Last {n} {n === 1 ? 'hour' : 'hours'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {target ? (
            <>
              {card(target)}
              <History key={target.id} base={base} target={target} hours={hours} />
            </>
          ) : (
            <p className={panel}>
              No matching monitors. {metricsPage ? 'Add one in Resource Monitoring.' : ''}
            </p>
          )}
          {resourcePage && (
            <>
              {manage && !!choices.length && (
                <form
                  className={panel + ' ' + grid + ' items-end'}
                  onSubmit={form((d) =>
                    send('targets', {
                      resourceId: d.get('resource'),
                      scenario: d.get('scenario'),
                      interval: Number(d.get('interval')),
                    }),
                  )}
                >
                  <label className={label}>
                    Mock compute instance
                    <select className={field} name="resource">
                      {choices.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} · {r.account}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Scenario />
                  <Interval />
                  <Button type="submit" disabled={busy}>
                    Start monitoring
                  </Button>
                </form>
              )}
              <div className={panel + ' space-y-2'}>
                <h2 className="font-semibold">Inventory coverage</h2>
                {!inventory.length && <p>Sync a Mock Cloud account to discover compute instances.</p>}
                {inventory.map((r) => (
                  <div key={r.id} className={row + ' border-t py-2'}>
                    <span>
                      {r.name} · {r.account}
                    </span>
                    <span className={muted}>
                      {resourceState(r) === 'Available' && items.some((t) => t.resourceId === r.id)
                        ? 'Monitored'
                        : resourceState(r)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
          {http &&
            manage &&
            (destinations.length ? (
              <form
                className={panel + ' ' + grid + ' items-end'}
                onSubmit={form((d) =>
                  send('uptime', {
                    origin: d.get('origin'),
                    interval: Number(d.get('interval')),
                    timeout: Number(d.get('timeout')),
                    expected: Number(d.get('expected')),
                  }),
                )}
              >
                <label className={label}>
                  Approved origin
                  <select name="origin" className={field}>
                    {destinations.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </label>
                <Interval />
                <Expected />
                <label className={label}>
                  Timeout (ms)
                  <Input type="number" name="timeout" min="1000" max="10000" defaultValue="3000" required />
                </label>
                <Button type="submit" disabled={busy}>
                  Add uptime check
                </Button>
              </form>
            ) : (
              <p className={muted}>
                No additional approved origins. An operator must authorize each origin for this workspace.
              </p>
            ))}
        </>
      )}
      {section === 'rules' && manage && target && (
        <form
          className={panel + ' ' + grid + ' items-end'}
          onSubmit={form((d) =>
            send('rules', {
              targetId: target.id,
              kind: ruleKind,
              threshold: Number(d.get('threshold') ?? 1),
              consecutive: Number(d.get('consecutive')),
            }),
          )}
        >
          {selectTarget}
          <label className={label}>
            Condition
            <select className={field} value={ruleKind} onChange={(e) => setKind(e.target.value as RuleKind)}>
              {ruleKinds
                .filter((k) => supported(k, target.kind === 'http'))
                .map((k) => (
                  <option value={k} key={k}>
                    {titles[k]}
                  </option>
                ))}
            </select>
          </label>
          {needsThreshold(ruleKind) && (
            <label className={label}>
              {ruleKind === 'queue_backlog' ? 'Queued runs' : 'Threshold (%)'}
              <Input
                key={ruleKind}
                required
                name="threshold"
                type="number"
                min="1"
                max="100"
                defaultValue={ruleKind === 'queue_backlog' ? 5 : 90}
              />
            </label>
          )}
          <label className={label}>
            Consecutive checks
            <Input type="number" name="consecutive" defaultValue="2" min="1" max="10" required />
          </label>
          <Button type="submit" disabled={busy}>
            Create rule
          </Button>
        </form>
      )}
      {(section === 'rules' || section === 'alerts') && (
        <section className={panel + ' space-y-3'}>
          <h2 className="font-semibold">Rule status</h2>
          {!rules.length && (
            <p>{items.length ? 'No alert rules yet.' : 'Create a monitor before adding a rule.'}</p>
          )}
          {rules.map(({ rule: r, instance: i }) => (
            <div key={r.id} className={row + ' border-t pt-3'}>
              <div>
                <p className="font-medium">
                  {titles[r.kind]} · {targetName(r.targetId)}
                </p>
                <p className={muted}>
                  {needsThreshold(r.kind)
                    ? 'At least ' + r.threshold + (r.kind === 'queue_backlog' ? ' queued' : '%') + ' · '
                    : ''}
                  {r.consecutive} consecutive checks{i ? ' · ' + time(i.updatedAt) : ''}
                </p>
              </div>
              <Status state={i?.state ?? 'Awaiting evaluation'} />
            </div>
          ))}
        </section>
      )}
      {section === 'alerts' && (
        <section className={panel + ' space-y-3'}>
          <h2 className="font-semibold">In-app notifications</h2>
          {!notifications.length && <p>No notifications yet.</p>}
          {notifications.map((n) => {
            const r = rules.find((x) => x.rule.id === n.ruleId)?.rule;
            return (
              <div key={n.id} className={row + ' border-t pt-3'}>
                <div>
                  <p>
                    {n.event === 'recovery' ? 'Recovered' : 'Firing'} ·{' '}
                    {r ? titles[r.kind] + ' · ' + targetName(r.targetId) : 'Alert'}
                  </p>
                  <p className={muted}>{time(n.createdAt)}</p>
                </div>
                {n.readAt ? (
                  <span className={muted}>Read</span>
                ) : manage ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => send('notifications/' + n.id + '/read')}
                  >
                    Mark read
                  </Button>
                ) : (
                  'Unread'
                )}
              </div>
            );
          })}
        </section>
      )}
      {section === 'monitorSettings' && (
        <>
          {!items.length && <p>No monitors configured.</p>}
          {items.map((t) => (
            <section key={t.id} className={panel + ' space-y-4'}>
              <div>
                <h2 className="font-semibold break-all">{t.label}</h2>
                <p className={muted}>
                  {source(t)} · {t.enabled ? 'Enabled' : 'Paused'} · Every {t.interval}s
                </p>
              </div>
              {manage && (
                <>
                  <form
                    className={grid + ' items-end'}
                    onSubmit={form((d) =>
                      send('targets/' + t.id + '/settings', {
                        enabled: d.has('enabled'),
                        interval: Number(d.get('interval')),
                        ...(t.kind === 'mock'
                          ? { scenario: d.get('scenario') }
                          : { expected: Number(d.get('expected')) }),
                      }),
                    )}
                  >
                    {t.kind === 'mock' ? (
                      <Scenario initial={t.scenario} />
                    ) : (
                      <Expected initial={t.expected!} />
                    )}
                    <Interval initial={t.interval} />
                    <label className="flex items-center gap-2 py-2">
                      <input type="checkbox" name="enabled" defaultChecked={t.enabled} />
                      Enabled
                    </label>
                    <Button type="submit" disabled={busy}>
                      Save settings
                    </Button>
                  </form>
                  <div className={row}>
                    <p className={muted}>
                      {t.maintenance
                        ? 'Alerts muted until ' + time(t.maintenance)
                        : 'Maintenance pauses alert evaluation while collection continues.'}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        send('targets/' + t.id + '/maintenance', { minutes: t.maintenance ? 0 : 60 })
                      }
                    >
                      {t.maintenance ? 'End maintenance' : 'Mute for one hour'}
                    </Button>
                  </div>
                </>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
