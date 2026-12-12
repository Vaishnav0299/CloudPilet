import { randomUUID } from 'node:crypto';
import {
  and,
  cloudAccounts,
  inArray,
  isNull,
  lt,
  or,
  syncRuns,
  type Database,
} from '@cloudpilot/db';
import type { CloudSyncJobPayload } from '@cloudpilot/shared';

export interface SchedulerQueue {
  enqueueSync(payload: CloudSyncJobPayload): Promise<string>;
}

export async function enqueueDueScheduledSyncs(options: {
  db: Database;
  queue: SchedulerQueue;
  intervalMinutes: number;
  now?: Date;
}): Promise<number> {
  if (options.intervalMinutes <= 0) {
    return 0;
  }

  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.intervalMinutes * 60_000);

  const dueAccounts = await options.db
    .select()
    .from(cloudAccounts)
    .where(
      and(
        inArray(cloudAccounts.status, ['connected', 'error', 'permission_denied']),
        or(isNull(cloudAccounts.lastSyncedAt), lt(cloudAccounts.lastSyncedAt, cutoff)),
      ),
    );

  if (dueAccounts.length === 0) {
    return 0;
  }

  const activeRuns = await options.db
    .select({ cloudAccountId: syncRuns.cloudAccountId })
    .from(syncRuns)
    .where(
      and(
        inArray(
          syncRuns.cloudAccountId,
          dueAccounts.map((a) => a.id),
        ),
        inArray(syncRuns.status, ['queued', 'running']),
      ),
    );
  const busyAccountIds = new Set(activeRuns.map((r) => r.cloudAccountId));

  let enqueued = 0;
  for (const account of dueAccounts) {
    if (busyAccountIds.has(account.id)) {
      continue;
    }

    const syncRunId = randomUUID();
    const correlationId = `sched-${randomUUID()}`;

    await options.db.insert(syncRuns).values({
      id: syncRunId,
      workspaceId: account.workspaceId,
      cloudAccountId: account.id,
      trigger: 'scheduled',
      status: 'queued',
      credentialVersion: account.credentialVersion,
      correlationId,
    });

    await options.queue.enqueueSync({
      syncRunId,
      workspaceId: account.workspaceId,
      cloudAccountId: account.id,
      correlationId,
      trigger: 'scheduled',
      credentialVersion: account.credentialVersion,
    });
    enqueued += 1;
  }

  return enqueued;
}
