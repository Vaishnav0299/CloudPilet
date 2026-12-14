import { randomUUID } from 'node:crypto';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { advanceAlert, AppError, type Observation } from '@cloudpilot/shared';
import type { Database } from './client.js';
import { managementTransaction, type Transaction } from './operations.js';
import {
  monitoringTargets as targets,
  monitoringRuns as runs,
  alertRules,
  alertInstances,
  monitoringNotifications as notices,
  maintenanceWindows,
  budgetAlerts,
  securityEvents,
  auditLogs,
  notificationChannels,
} from './schema.js';

export type Target = typeof targets.$inferSelect;
export type Collection = typeof runs.$inferSelect;
export const targetKey = (ws: string, id: string) => and(eq(targets.workspaceId, ws), eq(targets.id, id));
export const runKeyFor = (ws: string, target: string, id: string) =>
  and(eq(runs.workspaceId, ws), eq(runs.targetId, target), eq(runs.id, id));
export async function requestCollection(tx: Transaction, target: Target, now = new Date()) {
  const { workspaceId, id: targetId } = target;
  const [active] = await tx
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.workspaceId, workspaceId),
        eq(runs.targetId, targetId),
        inArray(runs.state, ['queued', 'running']),
      ),
    );
  if (active) return active.id;
  if (!target.enabled)
    throw new AppError({ code: 'CONFLICT', message: 'Monitoring paused', statusCode: 409 });
  if (target.lastRequest && +now - +target.lastRequest < 5000)
    throw new AppError({
      code: 'CONFLICT',
      message: 'Wait five seconds between collections',
      statusCode: 429,
    });
  const id = randomUUID();
  await tx.insert(runs).values({ workspaceId, targetId, id, revision: target.revision });
  await tx
    .update(targets)
    .set({ lastRequest: now, nextAt: new Date(+now + target.interval * 1000) })
    .where(targetKey(workspaceId, targetId));
  return id;
}

export async function acknowledgeInApp(
  tx: Transaction,
  workspaceId: string,
  id: string,
  channel: 'budget' | 'monitoring' | 'security',
) {
  const table = channel === 'budget' ? budgetAlerts : channel === 'security' ? securityEvents : notices;
  const updated = await tx
    .update(table)
    .set({ readAt: new Date() })
    .where(and(eq(table.workspaceId, workspaceId), eq(table.id, id), isNull(table.readAt), channel === 'security' ? eq(securityEvents.notify,true) : undefined))
    .returning({ id: table.id });
  return updated.length > 0;
}

interface Evidence {
  key: string;
  status: string;
  sample?: Observation;
  now: Date;
  backlog?: number;
  workerLost?: boolean;
}
export async function evaluateMonitoring(tx: Transaction, target: Target, e: Evidence) {
  const { workspaceId, id: targetId } = target;
  const [window] = await tx
    .select()
    .from(maintenanceWindows)
    .where(and(eq(maintenanceWindows.workspaceId, workspaceId), eq(maintenanceWindows.targetId, targetId)));
  if (!target.enabled || (window && window.start <= e.now && window.end > e.now)) return;
  const rules = await tx
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.workspaceId, workspaceId), eq(alertRules.targetId, targetId)));
  for (const rule of rules) {
    const kind = rule.kind;
    let active: boolean | null = null;
    if (e.backlog !== undefined) {
      if (kind === 'queue_backlog') active = e.backlog >= rule.threshold;
      if (kind === 'worker_failure') active = !!e.workerLost || e.status === 'failed';
      if (kind === 'missing' && e.workerLost) active = true;
    } else if (kind === 'missing')
      active =
        !e.sample ||
        e.status !== 'collected' ||
        (target.kind === 'mock' && Object.values(e.sample.values).some((x) => x === null));
    else if (kind === 'endpoint' && e.sample) active = e.sample.values.availability === 0;
    else if (kind === 'worker_failure') active = e.status === 'failed';
    else if (
      (kind === 'cpu' || kind === 'memory' || kind === 'disk') &&
      e.status === 'collected' &&
      e.sample
    ) {
      const value = e.sample.values[kind];
      active = value === null ? null : value >= rule.threshold;
    }
    if (active === null) continue;
    const [last] = await tx
      .select()
      .from(alertInstances)
      .where(and(eq(alertInstances.workspaceId, workspaceId), eq(alertInstances.ruleId, rule.id)));
    if (last?.lastEvent === e.key) continue;
    const next = advanceAlert(last ?? { state: 'resolved', breaches: 0 }, active, rule.consecutive);
    const episode = (last?.episode ?? 0) + (next.event === 'firing' ? 1 : 0);
    const fields = {
      episode,
      breaches: next.breaches,
      state: next.state,
      lastEvent: e.key,
      updatedAt: e.now,
    };
    await tx
      .insert(alertInstances)
      .values({ workspaceId, ruleId: rule.id, ...fields })
      .onConflictDoUpdate({ target: [alertInstances.workspaceId, alertInstances.ruleId], set: fields });
    if (next.event) {
      await tx
        .insert(notificationChannels)
        .values({ id: 'monitoring-' + workspaceId, workspaceId, kind: 'in_app', enabled: true })
        .onConflictDoNothing();
      await tx
        .insert(notices)
        .values({ id: randomUUID(), workspaceId, ruleId: rule.id, episode, event: next.event })
        .onConflictDoNothing();
      await tx
        .insert(auditLogs)
        .values({
          workspaceId,
          id: randomUUID(),
          action: 'monitoring.' + next.event,
          targetType: 'alert_rule',
          targetId: rule.id,
          outcome: 'success',
          metadata: { kind, episode },
        });
    }
  }
}

// The API observes the database queue independently so a stopped worker cannot suppress its own alert.
export async function watchMonitoring(db: Database, now = new Date()) {
  const monitored = await db
    .selectDistinct({ id: alertRules.targetId, ws: alertRules.workspaceId })
    .from(alertRules)
    .where(inArray(alertRules.kind, ['queue_backlog', 'worker_failure', 'missing']));
  for (const { id, ws } of monitored)
    await managementTransaction(db, ws, async (tx) => {
      const [t] = await tx.select().from(targets).where(targetKey(ws, id));
      if (!t?.enabled) return;
      const [queued] = await tx
        .select({ n: count() })
        .from(runs)
        .where(and(eq(runs.workspaceId, ws), eq(runs.state, 'queued')));
      const [active] = await tx
        .select({ created: runs.createdAt })
        .from(runs)
        .where(
          and(eq(runs.workspaceId, ws), eq(runs.targetId, id), inArray(runs.state, ['queued', 'running'])),
        );
      // An explicit no-data result is evidence that the worker ran. Only overdue work indicates a stalled worker.
      const late = +now > +(active?.created ?? t.nextAt) + 90000;
      await evaluateMonitoring(tx, t, {
        key: 'watch-' + Math.floor(+now / 30000),
        status: t.status,
        now,
        backlog: queued?.n ?? 0,
        workerLost: late,
      });
    });
}
