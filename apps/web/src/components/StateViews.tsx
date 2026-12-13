import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  ShieldAlert,
  Unplug,
  XCircle,
} from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiClientError } from '@/lib/api';

const STATUS_MAP: Record<string, { label: string; tone: BadgeTone; kind: 'ok' | 'warn' | 'err' | 'neutral' }> = {
  partial: { label: 'Partial sync', tone: 'warning', kind: 'warn' },
  connected: { label: 'Connected', tone: 'success', kind: 'ok' },
  active: { label: 'Active', tone: 'success', kind: 'ok' },
  succeeded: { label: 'Succeeded', tone: 'success', kind: 'ok' },
  success: { label: 'Success', tone: 'success', kind: 'ok' },
  syncing: { label: 'Syncing', tone: 'warning', kind: 'warn' },
  running: { label: 'Running', tone: 'warning', kind: 'warn' },
  queued: { label: 'Queued', tone: 'neutral', kind: 'neutral' },
  degraded: { label: 'Degraded', tone: 'warning', kind: 'warn' },
  stopped: { label: 'Stopped', tone: 'neutral', kind: 'neutral' },
  disconnected: { label: 'Disconnected', tone: 'danger', kind: 'err' },
  permission_denied: { label: 'Permission denied', tone: 'danger', kind: 'err' },
  denied: { label: 'Denied', tone: 'danger', kind: 'err' },
  error: { label: 'Error', tone: 'danger', kind: 'err' },
  failed: { label: 'Failed', tone: 'danger', kind: 'err' },
  failure: { label: 'Failure', tone: 'danger', kind: 'err' },
  deleted_upstream: { label: 'Deleted upstream', tone: 'neutral', kind: 'neutral' },
  authorized: { label: 'Authorized', tone: 'success', kind: 'ok' },
  unsupported: { label: 'Unsupported', tone: 'neutral', kind: 'neutral' },
  temporarily_unavailable: { label: 'Unavailable', tone: 'warning', kind: 'warn' },
  unknown: { label: 'Unknown', tone: 'neutral', kind: 'neutral' },
};

export function StatusBadge({ status }: { status: string }) {
  const entry = STATUS_MAP[status] ?? { label: status, tone: 'neutral' as BadgeTone, kind: 'neutral' as const };
  return (
    <Badge tone={entry.tone}>
      {entry.kind === 'ok' && <CheckCircle2 className="size-3.5" aria-hidden="true" />}
      {entry.kind === 'warn' && <Clock className="size-3.5" aria-hidden="true" />}
      {entry.kind === 'err' && status === 'disconnected' && (
        <Unplug className="size-3.5" aria-hidden="true" />
      )}
      {entry.kind === 'err' && status !== 'disconnected' && (
        <XCircle className="size-3.5" aria-hidden="true" />
      )}
      {entry.kind === 'neutral' && <AlertTriangle className="size-3.5" aria-hidden="true" />}
      <span>{entry.label}</span>
    </Badge>
  );
}

export function LoadingPanel({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-3 rounded-md border border-border bg-card p-6 text-sm text-muted-foreground"
    >
      <RefreshCw className="size-4 animate-spin text-primary" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyPanel({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-md border border-border bg-card p-8 text-left">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="mt-1 max-w-xl text-sm text-muted-foreground">{description}</p>
      {actionLabel && onAction && (
        <div className="mt-4">
          <Button onClick={onAction}>{actionLabel}</Button>
        </div>
      )}
    </div>
  );
}

export function PermissionDeniedPanel({
  title = 'Permission denied',
  message,
  requiredPermission,
  currentRole,
}: {
  title?: string;
  message: string;
  requiredPermission?: string;
  currentRole?: string;
}) {
  return (
    <div
      role="alert"
      className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-6 text-[var(--status-danger-fg)]"
    >
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-sm">{message}</p>
          {(requiredPermission || currentRole) && (
            <p className="font-mono text-xs">
              {currentRole ? `Current role: ${currentRole}` : ''}
              {currentRole && requiredPermission ? ' | ' : ''}
              {requiredPermission ? `Required permission: ${requiredPermission}` : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function ErrorPanel({
  error,
  onRetry,
  currentRole,
}: {
  error: unknown;
  onRetry?: () => void;
  currentRole?: string;
}) {
  if (error instanceof ApiClientError && (error.statusCode === 403 || error.code === 'FORBIDDEN')) {
    const reqPerm =
      typeof error.details?.requiredPermission === 'string'
        ? error.details.requiredPermission
        : undefined;
    const role =
      typeof error.details?.currentRole === 'string' ? error.details.currentRole : currentRole;
    return (
      <PermissionDeniedPanel
        message={error.message}
        requiredPermission={reqPerm}
        currentRole={role}
      />
    );
  }

  const code = error instanceof ApiClientError ? error.code : 'REQUEST_FAILED';
  const message =
    error instanceof Error ? error.message : 'Unable to load workspace data from the API server.';

  return (
    <div
      role="alert"
      className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-5 text-[var(--status-danger-fg)]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold">Error ({code})</h2>
            <p className="text-sm">{message}</p>
          </div>
        </div>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    </div>
  );
}

export function StaleDataBanner({
  staleAccountCount,
  onNavigateAccounts,
}: {
  staleAccountCount: number;
  onNavigateAccounts: () => void;
}) {
  if (staleAccountCount <= 0) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning-fg)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-2">
        <Clock className="size-4 shrink-0" aria-hidden="true" />
        <span>
          Inventory includes stale data from {staleAccountCount}{' '}
          {staleAccountCount === 1 ? 'account' : 'accounts'} (last sync failed or exceeded the
          freshness window).
        </span>
      </div>
      <Button variant="outline" size="sm" onClick={onNavigateAccounts}>
        Review accounts
      </Button>
    </div>
  );
}

export function DisconnectedAccountBanner({
  disconnectedCount,
  permissionDeniedCount,
  onNavigateAccounts,
}: {
  disconnectedCount: number;
  permissionDeniedCount: number;
  onNavigateAccounts: () => void;
}) {
  if (disconnectedCount === 0 && permissionDeniedCount === 0) {
    return null;
  }

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-3 text-sm text-[var(--status-danger-fg)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-2">
        <Unplug className="size-4 shrink-0" aria-hidden="true" />
        <span>
          {disconnectedCount > 0
            ? `${disconnectedCount} cloud ${disconnectedCount === 1 ? 'account is' : 'accounts are'} disconnected. `
            : ''}
          {permissionDeniedCount > 0
            ? `${permissionDeniedCount} cloud ${permissionDeniedCount === 1 ? 'account lacks' : 'accounts lack'} upstream permissions.`
            : ''}
        </span>
      </div>
      <Button variant="outline" size="sm" onClick={onNavigateAccounts}>
        Inspect credentials
      </Button>
    </div>
  );
}

export function PartialSyncBanner({
  partialAccountCount,
  onNavigateAccounts,
}: {
  partialAccountCount: number;
  onNavigateAccounts: () => void;
}) {
  if (partialAccountCount <= 0) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning-fg)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
        <span>
          {partialAccountCount}{' '}
          {partialAccountCount === 1 ? 'account has' : 'accounts have'} partially unavailable or
          permission-denied service scopes; existing inventory for those scopes was preserved.
        </span>
      </div>
      <Button variant="outline" size="sm" onClick={onNavigateAccounts}>
        Inspect scopes
      </Button>
    </div>
  );
}
