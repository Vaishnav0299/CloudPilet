import { randomUUID } from 'node:crypto';
import { auditLogs, type Database, type Transaction } from '@cloudpilot/db';
import { sanitizeMetadata } from '@cloudpilot/shared';

export interface AuditEntryInput {
  workspaceId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome: 'success' | 'denied' | 'failure';
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(db: Database | Transaction, entry: AuditEntryInput): Promise<void> {
  await db.insert(auditLogs).values({
    id: randomUUID(),
    workspaceId: entry.workspaceId ?? null,
    actorUserId: entry.actorUserId ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    outcome: entry.outcome,
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
    metadata: sanitizeMetadata(entry.metadata ?? {}),
  });
}
