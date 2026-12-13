import { areas } from './ConsoleShell';
import { ResourceManagement } from './ResourceManagement';
import { useState } from 'react';
import type {
  CloudResourceDto,
  CloudResourceKind,
  CloudResourceStatus,
  ProviderId,
  WorkspaceRole,
} from '@cloudpilot/shared';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import {
  DisconnectedAccountBanner,
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  PartialSyncBanner,
  StaleDataBanner,
  StatusBadge,
} from '@/components/StateViews';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';

const RESOURCE_TYPE_OPTIONS = [
  { value: 'cloudflare.zone', label: 'Cloudflare Zone' },
  { value: 'cloudflare.dns_record', label: 'Cloudflare DNS Record' },
  { value: 'cloudflare.worker', label: 'Cloudflare Worker' },
  { value: 'cloudflare.pages_project', label: 'Cloudflare Pages Project' },
  { value: 'cloudflare.r2_bucket', label: 'Cloudflare R2 Bucket' },
  { value: 'cloudflare.d1_database', label: 'Cloudflare D1 Database' },
  { value: 'cloudflare.kv_namespace', label: 'Cloudflare KV Namespace' },
  { value: 'cloudflare.tunnel', label: 'Cloudflare Tunnel' },
  { value: 'cloudflare.queue', label: 'Cloudflare Queue' },
];

export function ResourcesView({
  workspaceId,
  role,
  area,
  initialAccountId = '',
  onNavigateAccounts,
}: {
  workspaceId: string;
  role: WorkspaceRole;
  area?: keyof typeof areas;
  initialAccountId?: string;
  onNavigateAccounts: () => void;
}) {
  const [providerFilter, setProviderFilter] = useState<ProviderId | ''>('');
  const [accountFilter, setAccountFilter] = useState(initialAccountId);
  const [kindFilter, setKindFilter] = useState<CloudResourceKind | ''>('');
  const [resourceTypeFilter, setResourceTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<CloudResourceStatus | ''>('');
  const [region, setRegion] = useState('');
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState('recent');
  const [search, setSearch] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [selectedResource, setSelectedResource] = useState<CloudResourceDto | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['cloud-accounts', workspaceId],
    queryFn: () => api.listCloudAccounts(workspaceId),
    staleTime: 0,
  });

  const resourcesQuery = useQuery({
    staleTime: 0,
    queryKey: [
      'resources',
      workspaceId,
      providerFilter,
      accountFilter,
      area,
      kindFilter,
      resourceTypeFilter,
      statusFilter,
      search,
      region,
      tag,
      sort,
      includeDeleted,
      cursor,
    ],
    queryFn: () =>
      api.listResources(workspaceId, {
        providerId: providerFilter || undefined,
        cloudAccountId: accountFilter || undefined,
        area,
        kind: kindFilter || undefined,
        providerResourceType: resourceTypeFilter || undefined,
        status: statusFilter || undefined,
        region: region.trim() || undefined,
        tag: tag.trim() || undefined,
        sort,
        search: search.trim() || undefined,
        includeDeleted,
        cursor,
        limit: 20,
      }),
  });

  const accounts = accountsQuery.data?.items ?? [];
  const staleCount = accounts.filter((a) => a.isStale).length;
  const partialCount = accounts.filter((a) => a.hasPartialSync).length;
  const disconnectedCount = accounts.filter((a) => a.status === 'disconnected').length;
  const permissionDeniedCount = accounts.filter((a) => a.status === 'permission_denied').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{area ? areas[area] : 'Resource Inventory'}</h1>
          <p className="text-sm text-muted-foreground">
            Inspect synchronized resources and review available actions for each account.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void accountsQuery.refetch();
            void resourcesQuery.refetch();
          }}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      <DisconnectedAccountBanner
        disconnectedCount={disconnectedCount}
        permissionDeniedCount={permissionDeniedCount}
        onNavigateAccounts={onNavigateAccounts}
      />

      <StaleDataBanner staleAccountCount={staleCount} onNavigateAccounts={onNavigateAccounts} />

      <PartialSyncBanner partialAccountCount={partialCount} onNavigateAccounts={onNavigateAccounts} />

      {/* Filter toolbar */}
      <section
        aria-label="Filter inventory"
        className="grid gap-3 rounded-md border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-1">
          <Label htmlFor="filter-search">Search</Label>
          <Input
            id="filter-search"
            value={search}
            onChange={(e) => {
              setCursor(undefined);
              setSearch(e.target.value);
            }}
            placeholder="Name, ID, account or type"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-provider">Provider</Label>
          <select
            id="filter-provider"
            value={providerFilter}
            onChange={(e) => {
              setCursor(undefined);
              setProviderFilter(e.target.value as ProviderId | '');
            }}
            className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
          >
            <option value="">All providers</option>
            <option value="cloudflare">Cloudflare</option>
            <option value="mock">Mock Cloud</option>
          </select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-account">Account</Label>
          <select
            id="filter-account"
            value={accountFilter}
            onChange={(e) => {
              setCursor(undefined);
              setAccountFilter(e.target.value);
            }}
            className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
          >
            <option value="">All accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-kind">Kind</Label>
          <select
            id="filter-kind"
            value={kindFilter}
            onChange={(e) => {
              setCursor(undefined);
              setKindFilter(e.target.value as CloudResourceKind | '');
            }}
            className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
          >
            <option value="">All kinds</option>
            <option value="dns_zone">dns_zone</option>
            <option value="network">network</option>
            <option value="serverless_function">serverless_function</option>
            <option value="object_storage">object_storage</option>
            <option value="compute_instance">compute_instance</option>
            <option value="database">database</option>
            <option value="application_hosting">application_hosting</option>
            <option value="message_queue">message_queue</option>
          </select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-resource-type">Resource Type</Label>
          <select
            id="filter-resource-type"
            value={resourceTypeFilter}
            onChange={(e) => {
              setCursor(undefined);
              setResourceTypeFilter(e.target.value);
            }}
            className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
          >
            <option value="">All resource types</option>
            {RESOURCE_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-status">Status</Label>
          <select
            id="filter-status"
            value={statusFilter}
            onChange={(e) => {
              setCursor(undefined);
              setStatusFilter(e.target.value as CloudResourceStatus | '');
            }}
            className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
          >
            <option value="">All statuses</option>
            <option value="active">active</option>
            <option value="degraded">degraded</option>
            <option value="stopped">stopped</option>
            <option value="error">error</option>
            <option value="unknown">unknown</option>
            <option value="deleted_upstream">deleted_upstream</option>
          </select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="filter-region">Region</Label>
          <Input id="filter-region" value={region} placeholder="Exact region or scope"
            onChange={(e) => { setCursor(undefined); setRegion(e.target.value); }} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="filter-tag">Tag</Label>
          <Input id="filter-tag" value={tag} placeholder="Key, value or key=value"
            onChange={(e) => { setCursor(undefined); setTag(e.target.value); }} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="filter-sort">Sort by</Label>
          <select id="filter-sort" value={sort}
            className="min-h-11 w-full rounded-md border border-input bg-card px-2.5 text-sm sm:min-h-9"
            onChange={(e) => { setCursor(undefined); setSort(e.target.value); }}>
            <option value="recent">Most recently seen</option>
            <option value="oldest">Least recently seen</option>
            <option value="name">Name A–Z</option>
            <option value="name_desc">Name Z–A</option>
            <option value="region">Region</option>
            <option value="status">Status</option>
          </select>
        </div>
        <div className="flex items-end pb-1">
          <label className="inline-flex min-h-11 sm:min-h-9 items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => {
                setCursor(undefined);
                setIncludeDeleted(e.target.checked);
              }}
              className="size-4 accent-primary"
            />
            <span>Show deleted upstream</span>
          </label>
        </div>
      </section>

      {resourcesQuery.isLoading ? (
        <LoadingPanel message="Loading normalized cloud resources..." />
      ) : resourcesQuery.error ? (
        <ErrorPanel
          error={resourcesQuery.error}
          onRetry={() => void resourcesQuery.refetch()}
          currentRole={role}
        />
      ) : !resourcesQuery.data || resourcesQuery.data.items.length === 0 ? (
        <EmptyPanel
          title={accounts.length === 0 ? 'No cloud accounts connected yet' : 'No resources matched'}
          description={
            accounts.length === 0
              ? 'Connect a cloud account first to trigger resource discovery.'
              : 'No discovered resources match the current filter criteria, or the initial sync has not completed.'
          }
          actionLabel={accounts.length === 0 ? 'Go to Cloud Accounts' : undefined}
          onAction={accounts.length === 0 ? onNavigateAccounts : undefined}
        />
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Showing {resourcesQuery.data.items.length} of {resourcesQuery.data.totalCount} resources
            </span>
          </div>

          <div className="hidden overflow-x-auto rounded-md border border-border bg-card md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary text-xs font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">Resource</th>
                  <th className="px-4 py-2.5">Type &amp; Category</th>
                  <th className="px-4 py-2.5">Region</th>
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Last Seen</th>
                  <th className="px-4 py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {resourcesQuery.data.items.map((resource) => (
                  <tr key={resource.id} className="hover:bg-secondary/50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">{resource.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {resource.externalId}
                      </div>
                      {resource.parentExternalId && (
                        <div className="font-mono text-[11px] text-muted-foreground">
                          parent: {resource.parentExternalId}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-mono text-xs text-foreground">
                        {resource.providerResourceType ?? resource.kind}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {resource.kind}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{resource.region}</td>
                    <td className="px-4 py-2.5">
                      <div>{resource.cloudAccountName}</div>
                      <div className="text-xs capitalize text-muted-foreground">
                        {resource.providerId}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={resource.status} />
                        {resource.isStale && <Badge tone="warning">Stale</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {new Date(resource.lastSeenAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedResource(resource)}
                      >
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {resourcesQuery.data.items.map((resource) => (
              <article
                key={resource.id}
                className="space-y-2 rounded-md border border-border bg-card p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-foreground">{resource.name}</h3>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {resource.externalId}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <StatusBadge status={resource.status} />
                    {resource.isStale && <Badge tone="warning">Stale</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 font-mono text-xs text-muted-foreground">
                  <span>{resource.providerResourceType ?? resource.kind}</span>
                  <span>|</span>
                  <span>{resource.region}</span>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-muted-foreground">
                    {resource.cloudAccountName} ({resource.providerId})
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedResource(resource)}
                  >
                    Inspect
                  </Button>
                </div>
              </article>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2">
            {cursor && (
              <Button variant="outline" size="sm" onClick={() => setCursor(undefined)}>
                First page
              </Button>
            )}
            {resourcesQuery.data.nextCursor && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCursor(resourcesQuery.data?.nextCursor ?? undefined)}
              >
                Next page
              </Button>
            )}
          </div>
        </>
      )}

      <Dialog
        open={Boolean(selectedResource)}
        onOpenChange={(open) => !open && setSelectedResource(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selectedResource?.name}</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {selectedResource?.providerId} |{' '}
              {selectedResource?.providerResourceType ?? selectedResource?.kind} |{' '}
              {selectedResource?.region}
            </DialogDescription>
          </DialogHeader>
          {selectedResource && (
            <div className="space-y-4 text-sm">
              <ResourceManagement key={selectedResource.id} resource={selectedResource} role={role} />
              <div className="grid gap-2 rounded-md border border-border bg-secondary/50 p-3 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">First seen: </span>
                  <span className="font-mono text-foreground">
                    {new Date(selectedResource.firstSeenAt).toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Last seen: </span>
                  <span className="font-mono text-foreground">
                    {new Date(selectedResource.lastSeenAt).toLocaleString()}
                  </span>
                </div>
                <div>Provider status · {selectedResource.providerStatus ?? 'Unknown'}</div>
                <div>Last successful sync · {selectedResource.lastSyncedAt
                  ? new Date(selectedResource.lastSyncedAt).toLocaleString() : 'Unknown'}</div>
                {selectedResource.consoleUrl && (
                  <a className="font-medium text-primary underline" href={selectedResource.consoleUrl}
                    target="_blank" rel="noreferrer">Open in Cloudflare</a>
                )}
                {selectedResource.parentExternalId && (
                  <div className="sm:col-span-2">
                    <span className="text-muted-foreground">Parent resource: </span>
                    <span className="font-mono text-foreground">
                      {selectedResource.parentExternalId}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Tags
                </h3>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {Object.keys(selectedResource.tags).length === 0 ? (
                    <span className="text-xs text-muted-foreground">No tags recorded.</span>
                  ) : (
                    Object.entries(selectedResource.tags).map(([k, v]) => (
                      <Badge key={k} tone="neutral">
                        <span className="font-mono">
                          {k}={v}
                        </span>
                      </Badge>
                    ))
                  )}
                </div>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Sanitized Provider Metadata
                </h3>
                <pre className="mt-1.5 max-h-60 overflow-auto rounded-md border border-border bg-secondary p-3 font-mono text-xs text-foreground">
                  {JSON.stringify(selectedResource.metadata, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
