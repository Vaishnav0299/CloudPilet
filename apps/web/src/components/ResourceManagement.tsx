import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ActionDescriptor, ActionParams, CloudResourceDto, OperationPreview, Protection,
  ResourceActions, WorkspaceRole } from '@cloudpilot/shared';
import { apiRequest } from '@/lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

export const field = 'min-w-0 rounded-md border border-input bg-card px-2 py-2 text-sm';
export const panel = 'rounded-md border border-border bg-card p-4 text-sm';
export function endpoint(workspace: string) {
  return '/api/workspaces/' + encodeURIComponent(workspace) + '/management';
}
export function submit<T>(url: string, data: unknown, key?: string) {
  return apiRequest<T>(url, { method: 'POST', headers: key ? { 'Idempotency-Key': key } : {},
    body: JSON.stringify(data) });
}
export function Feedback({ error }: { error: Error | null }) {
  return error ? <p role="alert" className="text-sm text-[var(--status-danger-fg)]">{error.message}</p> : null;
}
export function Check({ label, value, change }: { label: string; value: boolean; change: (v: boolean) => void }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value}
    onChange={e => change(e.target.checked)} />{label}</label>;
}
export function Comparison({ plan }: { plan: OperationPreview }) {
  return <div className="space-y-2 text-sm">
    <div className="font-medium capitalize">{plan.risk} risk · {plan.environment}</div>
    <div className="overflow-hidden rounded-md border border-border">
      <div className="grid grid-cols-3 bg-secondary px-2 py-2 text-xs font-medium">
        <span>Setting</span><span>Current</span><span>Proposed</span>
      </div>
      {Array.from(new Set([...Object.keys(plan.before), ...Object.keys(plan.after)])).map(key => {
        const value = (v: unknown) => v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
        const changed = value(plan.before[key]) !== value(plan.after[key]);
        return <div key={key} className={'grid grid-cols-3 break-words border-t border-border px-2 py-2 text-xs ' +
          (changed ? 'bg-accent font-semibold' : '')}>
          <span className="capitalize">{key.replace(/([A-Z])/g,' $1')}</span>
          <span>{value(plan.before[key])}</span>
          <span>{value(plan.after[key])}</span>
        </div>;
      })}
    </div>
    {plan.warnings.map(w => <p className="text-xs" key={w}>{w}</p>)}
    <p className="text-xs font-medium">{plan.independent ? 'Requires approval by another admin or owner.' :
      plan.requiresApproval ? 'Requires owner confirmation in Approval requests.' : 'No additional approval required.'}
      {plan.freshLogin && ' Sign-in within the last five minutes required.'}</p>
  </div>;
}

function ActionForm({ action, resource, close }: { action: ActionDescriptor; resource: CloudResourceDto; close: () => void }) {
  const qc = useQueryClient();
  const url = endpoint(resource.workspaceId);
  const [params, setParams] = useState<ActionParams>({ simulation: 'normal', ...(action.id === 'resize' ? { size: 'medium' as const } : {}) });
  const [confirmed, confirm] = useState(false);
  const [cost, confirmCost] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const input = { resourceId: resource.id, action: action.id, params };
  const preview = useMutation({ mutationFn: () => submit<OperationPreview>(url + '/preview', input) });
  const request = useMutation({
    mutationFn: () => submit<{ operationId: string }>(url + '/operations',
      { ...input, fingerprint: preview.data?.fingerprint, confirmed, costConfirmed: cost }, key),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['management', resource.workspaceId] }),
  });
  const plan = preview.data;
  return <section className={panel + ' space-y-3'}>
    <h3 className="font-semibold">{action.label} · {resource.name}</h3>
    {request.data ? <p role="status">Request {request.data.operationId.slice(0,8)} submitted. See {plan?.requiresApproval ? 'Approval requests' : 'Operations history'}.</p> :
      plan ? <>
        <Comparison plan={plan} />
        {action.cost && <Check label="I acknowledge possible costs" value={cost} change={confirmCost} />}
        <Check label="I confirm this simulated operation" value={confirmed} change={confirm} />
        <Button disabled={request.isPending || !confirmed || (action.cost && !cost)} onClick={() => request.mutate()}>
          {plan.requiresApproval ? 'Request approval' : 'Submit operation'}</Button>
      </> : <fieldset disabled={preview.isPending} className="flex flex-col gap-3">
        {action.id === 'resize' && <label>Server size <select className={field} value={params.size}
          onChange={e => setParams({ ...params, size: e.target.value as ActionParams['size'] })}>
          {['small','medium','large'].map(s => <option key={s}>{s}</option>)}</select></label>}
        {action.id === 'dns_update' && <label>Mock A record address<Input placeholder="192.0.2.10"
          onChange={e => setParams({ ...params, address: e.target.value })} /></label>}
        <label>Simulation <select className={field} value={params.simulation}
          onChange={e => setParams({ ...params, simulation: e.target.value as ActionParams['simulation'] })}>
          {['normal','permission_denied','timeout','rate_limited','outage','interrupted','unknown'].map(s =>
            <option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label>
        <Button onClick={() => preview.mutate()}>Preview operation</Button>
      </fieldset>}
    <Feedback error={request.error ?? preview.error} />
    <Button variant="ghost" disabled={request.isPending} onClick={close}>{request.data ? 'Done' : 'Back to actions'}</Button>
  </section>;
}

export function ProtectionEditor({ initial, workspaceId, id }: { initial: Protection; workspaceId: string; id: string }) {
  const [values, set] = useState(initial);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => submit(endpoint(workspaceId) + '/protections/' + id, values),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['management', workspaceId] }),
  });
  return <details className="space-y-2">
    <summary className="cursor-pointer text-sm font-medium">Resource protections · {initial.environment} · {initial.locked ? 'Locked' : 'Deletion protected'}</summary>
    <select aria-label="Environment" className={field} value={values.environment}
      onChange={e => set({ ...values, environment: e.target.value as Protection['environment'] })}>
      {['development','staging','production'].map(v => <option key={v}>{v}</option>)}
    </select>
    <Check label="Block all operations" value={values.locked} change={locked => set({ ...values, locked })} />
    <Check label="Always require approval" value={values.requireApproval} change={requireApproval => set({ ...values, requireApproval })} />
    <Button disabled={save.isPending} size="sm" onClick={() => save.mutate()}>Save protections</Button>
    {save.isSuccess && <p role="status">Protections saved</p>}
    <Feedback error={save.error} />
  </details>;
}

export function ResourceManagement({ resource, role }: { resource: CloudResourceDto; role: WorkspaceRole }) {
  const { workspaceId, id } = resource;
  const qc = useQueryClient();
  const [selected, select] = useState<ActionDescriptor>();
  const query = useQuery({
    queryKey: ['management', workspaceId, 'actions', id],
    queryFn: () => apiRequest<ResourceActions>(endpoint(workspaceId) + '/resources/' + id + '/actions'),
    enabled: !resource.deletedAt && resource.providerId === 'mock',
    staleTime: 0, refetchInterval: 3000, retry: false,
  });
  const data = query.data;
  if (resource.providerId !== 'mock' || resource.deletedAt) return <p>Inventory only · {resource.cloudAccountName}</p>;
  return <section className="space-y-3">
    <p>{resource.cloudAccountName} · {resource.status}</p>
    <Feedback error={query.error} />
    {data && <>
      <p className="text-xs text-muted-foreground">Dependencies · {resource.parentExternalId || data.dependencies.join(', ') || 'None recorded'}</p>
      {role === 'owner' || role === 'admin' ? <ProtectionEditor workspaceId={workspaceId} id={id} initial={data.protection} /> :
        <p>{data.protection.environment} · {data.protection.locked ? 'Locked' : 'Deletion protected'}</p>}
      {selected ? <ActionForm resource={resource} action={selected} close={() => {
        select(undefined);
        void qc.invalidateQueries({ queryKey: ['resources', workspaceId] });
        void query.refetch();
      }} /> : <div className="flex flex-wrap gap-2">
        {data.reason && <p className="text-xs">{data.reason}</p>}
        {data.actions.map(a => <Button key={a.id} variant="outline" size="sm" onClick={() => select(a)}>{a.label}</Button>)}
      </div>}
      <details><summary className="cursor-pointer">Recent operations ({data.history.length})</summary>
        {data.history.map(o => <p className="py-1 text-xs" key={o.id}>{o.preview.action.label} · {o.status.replaceAll('_',' ')} · {new Date(o.createdAt).toLocaleString()}</p>)}
      </details>
    </>}
  </section>;
}
