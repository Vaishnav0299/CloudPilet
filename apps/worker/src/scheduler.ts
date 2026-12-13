import { randomUUID } from 'node:crypto';
import {
  and,
  cloudAccounts,
  eq,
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
  jobState?(id: string): Promise<string>;
}

export async function enqueueDueScheduledSyncs(options: {
  db: Database;
  queue: SchedulerQueue;
  intervalMinutes: number;
  now?: Date;
}): Promise<number> {
  const now = options.now ?? new Date();
  // A process can exit between committing a run and publishing its BullMQ job.
  // Reusing the run ID makes a second delivery safe if Redis already accepted it.
  const pending = await options.db.select().from(syncRuns).where(and(
    inArray(syncRuns.status, ['queued', 'running']),
    lt(syncRuns.createdAt, new Date(now.getTime() - 60_000)),
  ));
  const publish = async (run: typeof syncRuns.$inferSelect) => {
    const jobId = await options.queue.enqueueSync({
      syncRunId: run.id,
      workspaceId: run.workspaceId,
      cloudAccountId: run.cloudAccountId,
      correlationId: run.correlationId,
      trigger: run.trigger,
      credentialVersion: run.credentialVersion,
    });
    await options.db.update(syncRuns).set({ jobId }).where(eq(syncRuns.id, run.id));
  };
  let enqueued = 0;
  for (const run of pending) {
    const state = await options.queue.jobState?.(run.id);
    if (state && !['unknown', 'failed', 'completed'].includes(state)) continue;
    if (run.status === 'queued' && (state === 'unknown' || (!state && !run.jobId))) {
      await publish(run);
      enqueued++;
      continue;
    }
    if (!state) continue;
    // BullMQ normally reclaims stalled work. Release a stranded claim only once
    // the job has vanished or exhausted its attempts, under the account lock.
    await options.db.transaction(async (tx) => {
      const owner = and(eq(cloudAccounts.id, run.cloudAccountId), eq(cloudAccounts.workspaceId, run.workspaceId),
        eq(cloudAccounts.credentialVersion, run.credentialVersion));
      const [account] = await tx.select().from(cloudAccounts).where(owner).for('update');
      if (!account) return;
      const [released] = await tx.update(syncRuns).set({
        status: 'failed', errorCode: 'WORKER_INTERRUPTED', finishedAt: now,
        errorMessage: 'The queue job stopped before the sync completed',
      }).where(and(
        eq(syncRuns.id, run.id), eq(syncRuns.status, run.status),
        run.startedAt ? eq(syncRuns.startedAt, run.startedAt) : isNull(syncRuns.startedAt),
      )).returning({ id: syncRuns.id });
      if (released && account.status === 'syncing') {
        await tx.update(cloudAccounts).set({
          status: 'error', lastSyncStatus: 'failed', lastErrorCode: 'WORKER_INTERRUPTED',
          lastErrorMessage: 'The sync stopped before completion. Retry the sync.', updatedAt: now,
        }).where(owner);
      }
    });
  }
  if (options.intervalMinutes <= 0) return enqueued;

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

  for (const account of dueAccounts) {
    const run = await options.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(cloudAccounts)
        .where(and(eq(cloudAccounts.id, account.id), eq(cloudAccounts.credentialVersion, account.credentialVersion)))
        .for('update', { skipLocked: true });
      if (!locked || locked.status === 'disconnected' || (locked.lastSyncedAt && locked.lastSyncedAt >= cutoff)) {
        return;
      }
      const [busy] = await tx.select({ id: syncRuns.id }).from(syncRuns).where(and(
        eq(syncRuns.cloudAccountId, account.id), inArray(syncRuns.status, ['queued', 'running']),
      )).limit(1);
      if (busy) return;
      const [created] = await tx.insert(syncRuns).values({
        id: randomUUID(),
        workspaceId: account.workspaceId,
        cloudAccountId: account.id,
        trigger: 'scheduled',
        status: 'queued',
        credentialVersion: account.credentialVersion,
        correlationId: `sched-${randomUUID()}`,
      }).returning();
      return created;
    });
    if (run) {
      await publish(run);
      enqueued += 1;
    }
  }
  return enqueued;
}
