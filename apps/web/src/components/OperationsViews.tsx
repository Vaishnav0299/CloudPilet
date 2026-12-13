import { useState } from 'react';
import { hasPermission, WORKSPACE_ROLES, type WorkspaceRole } from '@cloudpilot/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, UserPlus } from 'lucide-react';
import {
  EmptyPanel,
  ErrorPanel,
  LoadingPanel,
  PermissionDeniedPanel,
  StatusBadge,
} from '@/components/StateViews';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';

export function SyncRunsView({ workspaceId, role }: { workspaceId: string; role: WorkspaceRole }) {
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  const query = useQuery({
    queryKey: ['sync-runs', workspaceId, cursor],
    queryFn: () => api.listSyncRuns(workspaceId, cursor),
    refetchInterval: (q) => {
      const active = q.state.data?.items.some(
        (run) => run.status === 'queued' || run.status === 'running',
      );
      return active ? 2000 : false;
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Sync Runs</h1>
          <p className="text-sm text-muted-foreground">
            Asynchronous BullMQ reconciliation history across workspace cloud accounts.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {query.isLoading ? (
        <LoadingPanel message="Loading sync run history..." />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} currentRole={role} />
      ) : !query.data || query.data.items.length === 0 ? (
        <EmptyPanel
          title="No sync runs recorded"
          description="Connect a cloud account or trigger a manual sync to queue your first discovery job."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-md border border-border bg-card md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary text-xs font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Trigger</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Discovered / +/-</th>
                  <th className="px-4 py-2.5">Started</th>
                  <th className="px-4 py-2.5">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.data.items.map((run) => (
                  <tr key={run.id} className="hover:bg-secondary/50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{run.cloudAccountName}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {run.correlationId.slice(0, 8)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 capitalize">{run.trigger}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={run.errorCode === 'PARTIAL_SYNC' ? 'partial' : run.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {run.discoveredCount} total (+{run.createdCount} / ~{run.updatedCount} / -
                      {run.deletedCount})
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {run.startedAt ? new Date(run.startedAt).toLocaleString() : 'Queued'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[var(--status-danger-fg)]">
                      {run.errorMessage ?? 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {query.data.items.map((run) => (
              <article key={run.id} className="space-y-2 rounded-md border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{run.cloudAccountName}</div>
                    <div className="font-mono text-xs text-muted-foreground">{run.trigger}</div>
                  </div>
                  <StatusBadge status={run.errorCode === 'PARTIAL_SYNC' ? 'partial' : run.status} />
                </div>
                <div className="font-mono text-xs text-muted-foreground">
                  {run.discoveredCount} total (+{run.createdCount} / ~{run.updatedCount} / -
                  {run.deletedCount})
                </div>
                {run.errorMessage && (
                  <p className="text-xs text-[var(--status-danger-fg)]">{run.errorMessage}</p>
                )}
              </article>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            {cursor && (
              <Button variant="outline" size="sm" onClick={() => setCursor(undefined)}>
                First page
              </Button>
            )}
            {query.data.nextCursor && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCursor(query.data?.nextCursor ?? undefined)}
              >
                Next page
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function AuditLogView({ workspaceId, role }: { workspaceId: string; role: WorkspaceRole }) {
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const canRead = hasPermission(role, 'audit_log:read');

  const query = useQuery({
    queryKey: ['audit-logs', workspaceId, cursor],
    queryFn: () => api.listAuditLogs(workspaceId, cursor),
    retry: false,
  });

  if (!canRead && !query.data) {
    return (
      <div className="space-y-5">
        <h1 className="text-xl font-semibold text-foreground">Audit Log</h1>
        <PermissionDeniedPanel
          message="Your workspace role does not permit viewing workspace audit logs."
          requiredPermission="audit_log:read"
          currentRole={role}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Audit Log</h1>
          <p className="text-sm text-muted-foreground">
            Immutable security and operational events scoped to this workspace.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {query.isLoading ? (
        <LoadingPanel message="Loading workspace audit log..." />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} currentRole={role} />
      ) : !query.data || query.data.items.length === 0 ? (
        <EmptyPanel
          title="No audit events yet"
          description="Workspace actions and permission checks appear here automatically."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-md border border-border bg-card md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary text-xs font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Actor</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Target</th>
                  <th className="px-4 py-2.5">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.data.items.map((entry) => (
                  <tr key={entry.id} className="hover:bg-secondary/50">
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <div>{entry.actorEmail ?? 'worker'}</div>
                      <div className="text-xs text-muted-foreground">{entry.actorRole ?? 'system'}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{entry.action}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {entry.targetType}
                      {entry.targetId ? `:${entry.targetId.slice(0, 8)}` : ''}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={entry.outcome} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {query.data.items.map((entry) => (
              <article key={entry.id} className="space-y-1.5 rounded-md border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium break-all">{entry.action}</span>
                  <StatusBadge status={entry.outcome} />
                </div>
                <div className="text-xs text-muted-foreground">
                  {entry.actorEmail ?? 'worker'} ({entry.actorRole ?? 'system'})
                </div>
                <div className="font-mono text-xs text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleString()}
                </div>
              </article>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            {cursor && (
              <Button variant="outline" size="sm" onClick={() => setCursor(undefined)}>
                First page
              </Button>
            )}
            {query.data.nextCursor && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCursor(query.data?.nextCursor ?? undefined)}
              >
                Next page
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function MembersView({ workspaceId, role }: { workspaceId: string; role: WorkspaceRole }) {
  const queryClient = useQueryClient();
  const canReadMembers = hasPermission(role, 'member:read');
  const canManageMembers = hasPermission(role, 'member:manage');

  const [email, setEmail] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'operator' | 'viewer'>('viewer');
  const [formError, setFormError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['members', workspaceId],
    queryFn: () => api.listMembers(workspaceId),
    retry: false,
  });

  const addMutation = useMutation({
    mutationFn: () => api.addMember(workspaceId, { email: email.trim(), role: newRole }),
    onSuccess: async () => {
      setEmail('');
      setFormError(null);
      await queryClient.invalidateQueries({ queryKey: ['members', workspaceId] });
      await queryClient.invalidateQueries({ queryKey: ['audit-logs', workspaceId] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to add member');
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ memberId, role: nextRole }: { memberId: string; role: WorkspaceRole }) =>
      api.updateMemberRole(workspaceId, memberId, nextRole),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['members', workspaceId] });
      await queryClient.invalidateQueries({ queryKey: ['audit-logs', workspaceId] });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (memberId: string) => api.removeMember(workspaceId, memberId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['members', workspaceId] });
      await queryClient.invalidateQueries({ queryKey: ['audit-logs', workspaceId] });
    },
  });

  if (!canReadMembers && !query.data) {
    return (
      <div className="space-y-5">
        <h1 className="text-xl font-semibold text-foreground">Members & RBAC</h1>
        <PermissionDeniedPanel
          message="Your workspace role does not permit viewing workspace members."
          requiredPermission="member:read"
          currentRole={role}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Members & RBAC</h1>
        <p className="text-sm text-muted-foreground">
          Backend-enforced workspace access control across owner, admin, operator, and viewer roles.
        </p>
      </div>

      {canManageMembers && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            addMutation.mutate();
          }}
          className="grid gap-3 rounded-md border border-border bg-card p-4 sm:grid-cols-[1fr_180px_auto] sm:items-end"
        >
          <div className="space-y-1">
            <Label htmlFor="member-email">Add registered user by email</Label>
            <Input
              id="member-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@example.com"
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="member-role">Role</Label>
            <select
              id="member-role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'admin' | 'operator' | 'viewer')}
              className="min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
            >
              <option value="viewer">viewer</option>
              <option value="operator">operator</option>
              <option value="admin">admin</option>
            </select>
          </div>
          <Button type="submit" disabled={addMutation.isPending}>
            <UserPlus className="size-4" aria-hidden="true" />
            <span>{addMutation.isPending ? 'Adding...' : 'Add member'}</span>
          </Button>
          {formError && (
            <p role="alert" className="text-sm text-[var(--status-danger-fg)] sm:col-span-3">
              {formError}
            </p>
          )}
        </form>
      )}

      {query.isLoading ? (
        <LoadingPanel message="Loading workspace members..." />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} currentRole={role} />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-md border border-border bg-card md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary text-xs font-medium text-muted-foreground">
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Joined</th>
                  {canManageMembers && <th className="px-4 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.data?.items.map((member) => (
                  <tr key={member.id} className="hover:bg-secondary/50">
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{member.name}</div>
                      <div className="text-xs text-muted-foreground">{member.email}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {canManageMembers && member.role !== 'owner' ? (
                        <select
                          aria-label={`Role for ${member.email}`}
                          value={member.role}
                          onChange={(e) =>
                            updateRoleMutation.mutate({
                              memberId: member.id,
                              role: e.target.value as WorkspaceRole,
                            })
                          }
                          className="min-h-11 sm:min-h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
                        >
                          {WORKSPACE_ROLES.filter((r) => r !== 'owner' || role === 'owner').map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge tone="neutral">{member.role}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                      {new Date(member.createdAt).toLocaleDateString()}
                    </td>
                    {canManageMembers && (
                      <td className="px-4 py-2.5 text-right">
                        {member.role !== 'owner' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => removeMutation.mutate(member.id)}
                            disabled={removeMutation.isPending}
                          >
                            Remove
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {query.data?.items.map((member) => (
              <article key={member.id} className="space-y-3 rounded-md border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{member.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{member.email}</div>
                  </div>
                  <Badge tone="neutral">{member.role}</Badge>
                </div>
                {canManageMembers && member.role !== 'owner' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Mobile role for ${member.email}`}
                      value={member.role}
                      onChange={(e) =>
                        updateRoleMutation.mutate({
                          memberId: member.id,
                          role: e.target.value as WorkspaceRole,
                        })
                      }
                      className="min-h-11 rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
                    >
                      {WORKSPACE_ROLES.filter((r) => r !== 'owner' || role === 'owner').map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => removeMutation.mutate(member.id)}
                      disabled={removeMutation.isPending}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
