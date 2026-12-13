import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  AppError, hasPermission, isWorkspaceRole, operationDto, policySchema, protectionSchema,
  type OperationState, type Protection,
} from '@cloudpilot/shared';
import type { Database } from './client.js';
import {
  accountCredentialRefs as refs, auditLogs, cloudAccounts, cloudResources, memberships,
  operationApprovals, operationEvents, operationOutbox, operationPolicies, resourceDependencies,
  resourceLocks, resourceOperations as ops, resourceProtections, workspaces,
} from './schema.js';

export type OperationRow = typeof ops.$inferSelect;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export const operationKey = (workspaceId: string, operationId: string) =>
  and(eq(ops.workspaceId, workspaceId), eq(ops.id, operationId));

export function operationView(row: OperationRow) {
  return operationDto.parse({ ...row, createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(), expiresAt: row.expiresAt.toISOString() });
}

function deny(message: string, statusCode = 409): never {
  throw new AppError({ message, statusCode,
    code: statusCode === 403 ? 'FORBIDDEN' : statusCode === 404 ? 'NOT_FOUND' : 'CONFLICT' });
}

export async function managementTransaction<T>(db: Database, workspaceId: string, fn: (tx: Transaction) => Promise<T>) {
  return db.transaction(async tx => {
    // Serialize policy/access revisions with claims, without holding the lock during queue delivery.
    const [ws] = await tx.select({ id: workspaces.id }).from(workspaces)
      .where(eq(workspaces.id, workspaceId)).for('update');
    if (!ws) return deny('Workspace unavailable', 404);
    return fn(tx);
  });
}

export async function readPolicy(db: Database | Transaction, workspaceId: string) {
  const [row] = await db.select().from(operationPolicies).where(eq(operationPolicies.workspaceId, workspaceId));
  return { policy: policySchema.parse(row?.policy ?? {}), revision: row?.revision ?? 'initial' };
}

export async function resourceContext(tx: Transaction, workspaceId: string, resourceId: string, requester: string) {
  const [target] = await tx.select({ accountId: cloudResources.cloudAccountId }).from(cloudResources)
    .where(and(eq(cloudResources.workspaceId, workspaceId), eq(cloudResources.id, resourceId)));
  if (!target) return deny('Resource unavailable', 404);
  const { accountId } = target;
  const [account] = await tx.select().from(cloudAccounts).where(and(
    eq(cloudAccounts.workspaceId, workspaceId), eq(cloudAccounts.id, accountId))).for('update');
  const [r] = await tx.select().from(cloudResources).where(and(eq(cloudResources.workspaceId, workspaceId),
    eq(cloudResources.id, resourceId), eq(cloudResources.cloudAccountId, accountId),
    isNull(cloudResources.deletedAt))).for('update');
  if (!r || !account || account.providerId !== r.providerId) return deny('Resource unavailable', 404);
  const [access] = await tx.select().from(refs).where(and(eq(refs.workspaceId, workspaceId), eq(refs.accountId, accountId)));
  const [override] = await tx.select().from(resourceProtections).where(and(
    eq(resourceProtections.workspaceId, workspaceId), eq(resourceProtections.resourceId, resourceId)));
  const { policy, revision } = await readPolicy(tx, workspaceId);
  const members = await tx.select({ id: memberships.userId, role: memberships.role }).from(memberships)
    .where(eq(memberships.workspaceId, workspaceId)).for('share');
  const role = members.find(m => m.id === requester)?.role;
  const dependencies = await tx.select({ id: cloudResources.id, status: cloudResources.status })
    .from(resourceDependencies).innerJoin(cloudResources, and(
      eq(resourceDependencies.dependencyId, cloudResources.id), eq(cloudResources.workspaceId, workspaceId),
      eq(cloudResources.cloudAccountId, accountId)))
    .where(and(eq(resourceDependencies.workspaceId, workspaceId), eq(resourceDependencies.resourceId, resourceId)))
    .orderBy(asc(cloudResources.id));
  if (r.parentExternalId) {
    const [parent] = await tx.select({ id: cloudResources.id, status: cloudResources.status })
      .from(cloudResources).where(and(eq(cloudResources.workspaceId, workspaceId),
        eq(cloudResources.cloudAccountId, accountId), eq(cloudResources.externalId, r.parentExternalId),
        isNull(cloudResources.deletedAt)));
    if (!parent) dependencies.push({ id: r.parentExternalId, status: 'unknown' });
    else if (!dependencies.some(dep => dep.id === parent.id)) dependencies.push(parent);
  }
  const sourceProduction = [r.tags.env, account.metadata.environment].some(v => v === 'production' || v === 'prod');
  const protection: Protection = protectionSchema.parse(override?.protection ?? {
    environment: sourceProduction ? 'production' : r.tags.env === 'staging' ? 'staging' : 'development',
    locked: false, requireApproval: false, deleteProtected: true,
  });
  if (sourceProduction) protection.environment = 'production';
  const ctx = {
    workspaceId, accountId, externalAccountId: account.externalAccountId, requester, owner: role === 'owner',
    members: members.length, inventoryVersion: account.credentialVersion, version: access?.version ?? 0,
    resource: { id: r.id, name: r.name, kind: r.kind, status: r.status, metadata: r.metadata,
      externalId: r.externalId, region: r.region, providerId: r.providerId, tags: r.tags },
    protection, sourceProduction, dependencies, policy,
    revisions: [revision, override?.revision ?? 'initial', r.updatedAt.toISOString()],
  };
  const canRequest = role && isWorkspaceRole(role) && hasPermission(role, 'operation:request');
  const validAccess = access?.enabled && access.secretRef && access.expiresAt.getTime() > Date.now() &&
    access.inventoryVersion === account.credentialVersion;
  const unavailable = !canRequest ? 'Your role cannot request operations.' :
    !validAccess ? 'Enable or rotate management access for this account.' :
    account.status !== 'connected' || account.lastSyncStatus !== 'succeeded' ||
    Date.now() - r.lastSeenAt.getTime() > 900_000 ? 'Sync this account before requesting an operation.' : null;
  return { ctx, unavailable, access, members };
}

export async function loadOperation(tx: Transaction, workspaceId: string, operationId: string) {
  const [op] = await tx.select().from(ops).where(operationKey(workspaceId, operationId)).for('update');
  if (!op) return deny('Operation unavailable', 404);
  return op;
}

export async function checkApproval(tx: Transaction, op: OperationRow, members: { id: string; role: string }[]) {
  if (op.expiresAt.getTime() <= Date.now()) return false;
  if (!op.preview.requiresApproval) return true;
  const [approval] = await tx.select().from(operationApprovals).where(and(
    eq(operationApprovals.workspaceId, op.workspaceId), eq(operationApprovals.operationId, op.id)));
  if (!approval || approval.decision !== 'approved' || approval.fingerprint !== op.preview.fingerprint ||
      approval.expiresAt.getTime() <= Date.now() || (op.preview.independent && approval.actor === op.requestedBy)) return false;
  return members.some(m => m.id === approval.actor && isWorkspaceRole(m.role) && hasPermission(m.role, 'operation:approve'));
}

export async function transition(tx: Transaction, op: OperationRow, status: OperationState,
  actor: string | null, code: string | null = null) {
  const { workspaceId, id: operationId } = op;
  const [updated] = await tx.update(ops).set({ status, updatedAt: new Date(), errorCode: code })
    .where(operationKey(workspaceId, operationId)).returning();
  if (!updated) return deny('Operation no longer exists');
  await tx.insert(operationEvents).values({ workspaceId, operationId, status, actor, code });
  await tx.insert(auditLogs).values({
    id: randomUUID(), workspaceId, actorUserId: actor, actorRole: actor ? null : 'operations-worker',
    action: 'operation.' + status, targetType: 'operation', targetId: operationId,
    outcome: ['failed', 'unknown'].includes(status) ? 'failure' : status === 'rejected' ? 'denied' : 'success',
    metadata: { action: op.action, resourceId: op.resourceId, accountId: op.accountId, code },
  });
  if (['failed','succeeded','expired','rejected','cancelled'].includes(status)) {
    await tx.delete(resourceLocks).where(eq(resourceLocks.operationId, operationId));
    if (code !== 'DELIVERY_EXHAUSTED') await tx.delete(operationOutbox).where(eq(operationOutbox.operationId, operationId));
  }
  return updated;
}

export async function queueOperation(tx: Transaction, op: OperationRow, actor: string) {
  const { id: operationId, accountId, resourceId, workspaceId } = op;
  const [lock] = await tx.insert(resourceLocks).values({ workspaceId, accountId, resourceId, operationId })
    .onConflictDoNothing().returning();
  if (!lock) return deny('Another operation holds the account lock. Wait or reconcile its outcome.');
  await tx.insert(operationOutbox).values({ workspaceId, operationId });
  return transition(tx, op, 'queued', actor);
}
