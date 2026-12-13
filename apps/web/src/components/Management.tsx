import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AccessDto, CloudAccountDto, OperationDto, OperationEvent, OperationPolicy, Protection, WorkspaceRole } from '@cloudpilot/shared';
import { api, apiRequest } from '@/lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import type { ManagementSection } from './ConsoleShell';
import { Check, Comparison, endpoint, Feedback, field, panel, ProtectionEditor, submit } from './ResourceManagement';

interface Props { workspaceId: string; role: WorkspaceRole; section: ManagementSection; userId: string }
const titles = { operations: 'Operations history', approvals: 'Approval requests', protections: 'Resource protections',
  policies: 'Policies', access: 'Management access' };
const canManage = (role: WorkspaceRole) => role === 'admin' || role === 'owner';
const pretty = (text: string) => text.replaceAll('_',' ');

function Access({ workspaceId, role, accounts }: Props & { accounts: CloudAccountDto[] }) {
  const qc = useQueryClient();
  const url = endpoint(workspaceId) + '/access';
  const query = useQuery({ queryKey: ['management', workspaceId, 'access'], queryFn: () =>
    apiRequest<{ items: AccessDto[] }>(url), refetchInterval: 15000 });
  const change = useMutation({
    mutationFn: ({ access, mode }: { access: AccessDto; mode: string }) =>
      submit(url + '/' + access.accountId, { mode, expectedVersion: access.version }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['management', workspaceId] }),
  });
  return <div className={panel + ' space-y-4'}>
    <p>Inventory access stays separate. Mock Cloud issues a scoped, one-hour simulation credential in hardened OpenBao.</p>
    {!accounts.length && <p>Connect a Mock Cloud account first.</p>}
    <Feedback error={query.error ?? change.error} />
    {query.data?.items.map(access => {
      const account = accounts.find(a => a.id === access.accountId);
      const actions = access.enabled ? ['rotate','disable','revoke'] : ['enable', ...(access.expiresAt ? ['revoke'] : [])];
      return <section key={access.accountId} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div><p className="font-medium">{account?.displayName}</p>
          <p className="text-xs text-muted-foreground">{account?.providerId} · {access.supported ?
            !access.ready ? 'Hardened OpenBao required' : access.enabled ?
              'Enabled · v' + access.version + ' · expires ' + new Date(access.expiresAt!).toLocaleString() : 'Disabled' : 'Inventory only'}</p>
        </div>
        {canManage(role) && access.supported && <div className="flex flex-wrap gap-2">
          {actions.map(mode => <Button key={mode} size="sm" variant={mode === 'enable' ? 'default' : 'outline'}
            disabled={change.isPending || (!access.ready && mode !== 'disable')}
            onClick={() => change.mutate({ access, mode })}>{mode[0]!.toUpperCase() + mode.slice(1)} access</Button>)}
        </div>}
      </section>;
    })}
  </div>;
}

function Policy({ initial, workspaceId, role, accounts }: Props & { initial: OperationPolicy; accounts: CloudAccountDto[] }) {
  const [p, set] = useState(initial);
  const save = useMutation({ mutationFn: () => submit(endpoint(workspaceId) + '/policy', p) });
  const toggle = <T extends string,>(list: T[], item: T) =>
    list.includes(item) ? list.filter(v => v !== item) : [...list, item];
  return <fieldset disabled={role !== 'owner' || save.isPending} className={panel + ' max-w-3xl space-y-4'}>
    <p>Only owners can edit workspace policy. Deletion and provisioning stay disabled. High-risk operations always require approval.</p>
    <Check label="Allow simulated operations" value={p.enabled} change={enabled => set({ ...p, enabled })} />
    <Check label="Prevent production changes" value={p.productionLocked} change={productionLocked => set({ ...p, productionLocked })} />
    <Check label="Block Mock Cloud" value={p.blockedProviders.includes('mock')}
      change={() => set({ ...p, blockedProviders: toggle(p.blockedProviders, 'mock') })} />
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1">Approval required from<select className={field} value={p.approvalFrom}
        onChange={e => set({ ...p, approvalFrom: e.target.value as OperationPolicy['approvalFrom'] })}>
        {['low','medium','high'].map(k => <option key={k}>{k}</option>)}</select></label>
      {(['approvalMinutes','windowStart','windowEnd'] as const).map((key, i) =>
        <label key={key} className="grid gap-1">{['Approval expiry (minutes)','Start hour (UTC)','End hour (UTC)'][i]}
          <Input type="number" value={p[key]} onChange={e => set({ ...p, [key]: Number(e.target.value) })} />
        </label>)}
    </div>
    <h2 className="font-semibold">Blocked operations</h2>
    <div className="flex flex-wrap gap-3">{(['start','stop','restart','resize','snapshot','dns_update'] as const).map(action =>
      <Check key={action} label={pretty(action)} value={p.blockedActions.includes(action)}
        change={() => set({ ...p, blockedActions: toggle(p.blockedActions, action) })} />)}</div>
    <h2 className="font-semibold">Blocked accounts</h2>
    {accounts.map(a => <Check key={a.id} label={a.displayName} value={p.blockedAccounts.includes(a.id)}
      change={() => set({ ...p, blockedAccounts: toggle(p.blockedAccounts, a.id) })} />)}
    <Button onClick={() => save.mutate()}>Save policy</Button>
    {save.isSuccess && <p role="status">Policy saved</p>}<Feedback error={save.error} />
  </fieldset>;
}

function Review({ op, role, userId }: Pick<Props,'role'|'userId'> & { op: OperationDto }) {
  const qc = useQueryClient();
  const [confirmed, set] = useState(false);
  const url = endpoint(op.workspaceId) + '/operations/' + op.id;
  const events = useQuery({ queryKey: ['management', op.workspaceId, 'events', op.id],
    queryFn: () => apiRequest<{ items: OperationEvent[] }>(url + '/events'), refetchInterval: 2000 });
  const decision = useMutation({
    mutationFn: (action: string) => submit(url + '/' + action, { confirmed, fingerprint: op.preview.fingerprint }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['management', op.workspaceId] });
      await qc.invalidateQueries({ queryKey: ['resources', op.workspaceId] });
    },
  });
  const independent = op.preview.independent && userId === op.requestedBy;
  return <>
    <DialogHeader><DialogTitle>{op.preview.action.label} · {op.resourceName}</DialogTitle>
      <DialogDescription>{pretty(op.status)} · {op.provider} · {op.id.slice(0,8)}</DialogDescription></DialogHeader>
    <p className="mb-2 break-words text-xs">Account · {op.accountId}<br />Requester · {op.requestedBy}</p>
    <Comparison plan={op.preview} />
    <fieldset className="mt-4 space-y-3" disabled={decision.isPending}>
      {op.status === 'awaiting_approval' && canManage(role) && <>
        <p className="text-xs">Expires {new Date(op.expiresAt).toLocaleString()}</p>
        {independent ? <p>A different owner or admin must approve.</p> :
          <Check label="I reviewed the exact configuration" value={confirmed} change={set} />}
        <div className="flex gap-2">
          {!independent && <Button disabled={!confirmed} onClick={() => decision.mutate('approve')}>Approve operation</Button>}
          <Button variant="outline" onClick={() => decision.mutate('reject')}>Reject request</Button>
        </div>
      </>}
      {['queued','awaiting_approval'].includes(op.status) && (canManage(role) || userId === op.requestedBy) &&
        <Button variant="outline" onClick={() => decision.mutate('cancel')}>Cancel request</Button>}
      {op.status === 'unknown' && role !== 'viewer' &&
        <Button onClick={() => decision.mutate('reconcile')}>Reconcile outcome</Button>}
    </fieldset>
    <Feedback error={decision.error ?? events.error} />
    <h3 className="mt-4 text-sm font-semibold">Operation events</h3>
    <ol className="mt-2 space-y-1 text-xs">{events.data?.items.map((event,i) =>
      <li key={i}>{new Date(event.createdAt).toLocaleTimeString()} · {pretty(event.status)} {event.code}</li>)}</ol>
  </>;
}

function History({ workspaceId, section, accounts, ...props }: Props & { accounts: CloudAccountDto[] }) {
  const [provider, setProvider] = useState('');
  const [account, setAccount] = useState('');
  const [resource, setResource] = useState('');
  const [date, setDate] = useState('');
  const [selected, set] = useState('');
  const [filter, setFilter] = useState('');
  const query = useQuery({ queryKey: ['management', workspaceId, 'operations'],
    queryFn: () => apiRequest<{ items: OperationDto[] }>(endpoint(workspaceId) + '/operations'), refetchInterval: 2000 });
  const all = query.data?.items ?? [];
  const current = all.find(op => op.id === selected);
  const rows = all.filter(op => (!provider || op.provider === provider) && (!account || op.accountId === account) &&
    (!resource || (op.resourceName + ' ' + op.resourceId).toLowerCase().includes(resource.toLowerCase())) &&
    (!date || new Date(op.createdAt).toLocaleDateString('sv-SE') === date) &&
    (section !== 'approvals' || op.status === 'awaiting_approval'));
  const groups = {
    Pending: ['requested','validating','approved','queued'], Approval: ['awaiting_approval'],
    Running: ['running','verifying'], Completed: ['succeeded'], Failed: ['failed'], Unknown: ['unknown'],
  };
  const visible = rows.filter(r => !filter || groups[filter as keyof typeof groups].includes(r.status));
  return <>
    <Feedback error={query.error} />
    {section === 'operations' && query.data && <div className="grid grid-cols-3 rounded-md border border-border bg-card md:grid-cols-6">
      {Object.entries(groups).map(([label, states]) => <button key={label} type="button" aria-pressed={label === filter}
        onClick={() => setFilter(filter === label ? '' : label)} className="p-3 text-left text-xs hover:bg-secondary aria-pressed:bg-accent">
        {label}<strong className="mt-1 block text-xl tabular-nums">{rows.filter(r => states.includes(r.status)).length}</strong>
      </button>)}
    </div>}
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <select className={field} aria-label="Provider" value={provider} onChange={e => setProvider(e.target.value)}>
        <option value="">All providers</option>{Array.from(new Set(accounts.map(a => a.providerId))).map(v => <option key={v}>{v}</option>)}
      </select>
      <select className={field} aria-label="Account" value={account} onChange={e => setAccount(e.target.value)}>
        <option value="">All accounts</option>{accounts.map(a => <option value={a.id} key={a.id}>{a.displayName}</option>)}
      </select>
      <Input aria-label="Resource" placeholder="Resource name or ID" value={resource} onChange={e => setResource(e.target.value)} />
      <Input type="date" aria-label="Request date" value={date} onChange={e => setDate(e.target.value)} />
    </div>
    <div className="divide-y divide-border rounded-md border border-border bg-card">
      {query.isLoading && <p className="p-4 text-sm">Loading operations…</p>}
      {query.data && visible.length === 0 && <p className="p-4 text-sm">No matching {section === 'approvals' ? 'approval requests' : 'operations'}.</p>}
      {visible.map(op => <article key={op.id} className="grid items-center gap-2 p-3 text-sm sm:grid-cols-[2fr_1fr_1fr_auto]">
        <div><p className="font-semibold">{op.preview.action.label} · {op.resourceName}</p>
          <p className="text-xs text-muted-foreground">{accounts.find(a => a.id === op.accountId)?.displayName} · {op.provider}</p></div>
        <time className="text-xs">{new Date(op.createdAt).toLocaleString()}</time>
        <div>
          <span className={'inline-block rounded border px-2 py-1 text-xs font-medium capitalize ' +
            (op.status === 'succeeded' ? 'border-emerald-600/50 text-emerald-700 dark:text-emerald-300' :
              op.status === 'unknown' || op.status === 'failed' ? 'border-amber-600/50 text-amber-800 dark:text-amber-300' : 'border-border')}>
            {pretty(op.status)}
          </span>
          {op.errorCode && <p className="mt-1 break-words text-xs text-muted-foreground">{pretty(op.errorCode.toLowerCase())}</p>}
        </div>
        <Button size="sm" variant="outline" onClick={() => set(op.id)}>Review</Button>
      </article>)}
    </div>
    <Dialog open={!!current} onOpenChange={value => { if (!value) set(''); }}>
      <DialogContent>{current && <Review key={current.id} {...props} op={current} />}</DialogContent>
    </Dialog>
  </>;
}

export default function Management(props: Props) {
  const { workspaceId: w, section } = props;
  const accounts = useQuery({ queryKey: ['cloud-accounts', w], queryFn: () => api.listCloudAccounts(w) });
  const policy = useQuery({ queryKey: ['management', w, 'policy'], enabled: section === 'policies',
    queryFn: () => apiRequest<OperationPolicy>(endpoint(w) + '/policy'), staleTime: 0, gcTime: 0 });
  const protections = useQuery({ queryKey: ['management', w, 'protections'], enabled: section === 'protections',
    queryFn: () => apiRequest<{ items: { resourceId: string; protection: Protection }[] }>(endpoint(w) + '/protections') });
  const shared = { ...props, accounts: accounts.data?.items ?? [] };
  return <main className="space-y-4">
    <h1 className="text-xl font-semibold">{titles[section]}</h1>
    <Feedback error={accounts.error ?? policy.error ?? protections.error} />
    {section === 'access' && <Access {...shared} />}
    {section === 'policies' && policy.data && <Policy {...shared} initial={policy.data} />}
    {section === 'protections' && <div className={panel + ' space-y-3'}>
      <p>Deletion is blocked for every resource. Inspect a resource in inventory to add a protection.</p>
      {protections.data?.items.map(p => <div key={p.resourceId} className="border-t border-border pt-3">
        <p className="break-all font-mono text-xs">{p.resourceId}</p>
        {canManage(props.role) ? <ProtectionEditor workspaceId={w} id={p.resourceId} initial={p.protection} /> :
          <p>{p.protection.environment} · {p.protection.locked ? 'Locked' : 'Deletion protected'}</p>}
      </div>)}
    </div>}
    {(section === 'operations' || section === 'approvals') && <History {...shared} />}
  </main>;
}
