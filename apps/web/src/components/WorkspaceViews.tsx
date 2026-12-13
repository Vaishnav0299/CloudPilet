import type { InventoryGroup } from '@cloudpilot/shared';
import { useQuery } from '@tanstack/react-query';
import { ErrorPanel, LoadingPanel, StatusBadge } from '@/components/StateViews';
import { Button } from '@/components/ui/button';
import { api, type WorkspaceSummary } from '@/lib/api';

const panel = 'rounded-md border border-border bg-card p-4';

function Breakdown({ title, groups, field }: {
  title: string;
  groups: InventoryGroup[];
  field: 'providerId' | 'kind' | 'status' | 'region' | 'resourceType';
}) {
  const totals = new Map<string, number>();
  let total = 0;
  for (const row of groups) {
    const key = row[field] ?? row.kind;
    totals.set(key, (totals.get(key) ?? 0) + row.count);
    total += row.count;
  }
  return (
    <section className={panel}>
      <h2 className="mb-4 text-sm font-semibold">{title}</h2>
      <dl className="space-y-3">
        {Array.from(totals).sort((a, b) => b[1] - a[1]).map(([key, value]) => (
          <div key={key} className="grid grid-cols-[1fr_auto] gap-1 text-sm">
            <dt className="break-all">{key.replaceAll('_', ' ')}</dt>
            <dd className="font-mono">{value}</dd>
            <div aria-hidden className="col-span-2 h-1 rounded-sm bg-secondary">
              <div className="h-full rounded-sm bg-primary" style={{ width: `${100 * value / total}%` }} />
            </div>
          </div>
        ))}
      </dl>
      {total === 0 && <p className="text-sm text-muted-foreground">No resources discovered yet.</p>}
    </section>
  );
}

export function WorkspaceInventory({
  workspaceId, infrastructure, onAccounts, onInventory,
}: {
  workspaceId: string;
  infrastructure: boolean;
  onAccounts: () => void;
  onInventory: (id: string) => void;
}) {
  const summary = useQuery({
    queryKey: ['inventory-summary', workspaceId],
    queryFn: () => api.inventorySummary(workspaceId),
    staleTime: 0,
    refetchInterval: 30_000,
  });
  const accounts = useQuery({
    queryKey: ['cloud-accounts', workspaceId],
    queryFn: () => api.listCloudAccounts(workspaceId),
    staleTime: 0,
    refetchInterval: (query) => query.state.data?.items.some((a) => a.status === 'syncing')
      ? 2_000 : 30_000,
  });
  const runs = useQuery({
    queryKey: ['sync-runs', workspaceId, 'recent'],
    queryFn: () => api.listSyncRuns(workspaceId),
    enabled: !infrastructure,
    staleTime: 0,
    refetchInterval: (query) => query.state.data?.items.some((r) =>
      r.status === 'running' || r.status === 'queued') ? 2_000 : 30_000,
  });
  const error = summary.error ?? accounts.error ?? runs.error;
  if (error) return <ErrorPanel error={error} onRetry={() => {
    void summary.refetch();
    void accounts.refetch();
    if (!infrastructure) void runs.refetch();
  }} />;
  if (!summary.data || !accounts.data || (!infrastructure && !runs.data)) {
    return <LoadingPanel message="Loading synchronized inventory..." />;
  }

  const groups = summary.data.items;
  const all = accounts.data.items;
  const connected = all.filter((a) => a.status === 'connected');
  const attention = all.filter((a) => a.isStale || a.hasPartialSync ||
    ['error', 'disconnected', 'permission_denied'].includes(a.status));
  const resourceCount = groups.reduce((total, row) => total + row.count, 0);

  if (infrastructure) {
    return (
      <div className="space-y-5">
        <h1 className="text-xl font-semibold">Infrastructure</h1>
        <div className="grid gap-4 lg:grid-cols-2">
          <Breakdown title="Regions and scopes" groups={groups} field="region" />
          <Breakdown title="Resource types" groups={groups} field="resourceType" />
        </div>
        <section className={panel}>
          <h2 className="mb-2 text-sm font-semibold">Inventory by account</h2>
          {all.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-sm">
              <div>
                <p className="font-medium">{a.displayName}</p>
                <p className="text-xs text-muted-foreground">{a.providerId} · {a.externalAccountId}</p>
              </div>
              <StatusBadge status={a.status} />
              <Button variant="outline" size="sm" onClick={() => onInventory(a.id)}>
                View {a.resourceCount} resources
              </Button>
            </div>
          ))}
          {!all.length && <Button onClick={onAccounts}>Cloud Accounts</Button>}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Overview</h1>
        <Button size="sm" variant="outline" onClick={onAccounts}>Manage accounts</Button>
      </div>
      <dl className="grid grid-cols-3 divide-x divide-border rounded-md border border-border bg-card py-4">
        {Object.entries({
          'Connected accounts': connected.length,
          'Resources': resourceCount,
          'Needs attention': attention.length,
        }).map(([label, value]) => (
          <div key={label} className="px-3 sm:px-5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-3">
        <Breakdown title="By provider" groups={groups} field="providerId" />
        <Breakdown title="By category" groups={groups} field="kind" />
        <Breakdown title="By status" groups={groups} field="status" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="mb-3 text-sm font-semibold">Recent syncs</h2>
          {!runs.data?.items.length && <p className="text-sm text-muted-foreground">No sync runs yet.</p>}
          {runs.data?.items.slice(0, 5).map((run) => (
            <div key={run.id} className="flex items-center justify-between gap-2 border-t border-border py-2 text-sm">
              <div>{run.cloudAccountName}<p className="text-xs text-muted-foreground">
                {new Date(run.createdAt).toLocaleString()} · {run.trigger}
              </p></div>
              <StatusBadge status={run.errorCode === 'PARTIAL_SYNC' ? 'partial' : run.status} />
            </div>
          ))}
        </section>
        <section className={panel}>
          <h2 className="mb-3 text-sm font-semibold">Accounts requiring attention</h2>
          {!attention.length && <p className="text-sm text-muted-foreground">No alerts.</p>}
          {attention.map((a) => (
            <div key={a.id} className="border-t border-border py-2 text-sm">
              <p>{a.displayName}</p>
              <p className="text-xs text-muted-foreground">
                {a.lastErrorMessage ?? (a.hasPartialSync ? 'Partial sync' : a.isStale ? 'Stale inventory' : a.status)}
              </p>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

export function WorkspaceSettings({ workspace, theme, onToggleTheme }: {
  workspace: WorkspaceSummary; theme: 'light' | 'dark'; onToggleTheme: () => void;
}) {
  return (
    <div className="max-w-xl space-y-5">
      <h1 className="text-xl font-semibold">Settings</h1>
      <dl className={panel}>
        {Object.entries({ Workspace: workspace.name, Slug: workspace.slug, 'Your role': workspace.role }).map(([key, value]) => (
          <div className="flex justify-between gap-3 py-2 text-sm" key={key}>
            <dt className="text-muted-foreground">{key}</dt><dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={panel + ' flex items-center justify-between gap-3 text-sm'}>
        <span>Console theme</span>
        <Button variant="outline" size="sm" onClick={onToggleTheme}>
          Use {theme === 'light' ? 'dark' : 'light'} theme
        </Button>
      </div>
    </div>
  );
}
