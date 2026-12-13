import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountCredentialRefs, cloudAccounts, cloudResources, eq, managementTransaction, memberships, operationAttempts,
  operationEvents, operationOutbox, queueOperation, resourceContext, resourceLocks, resourceOperations,
  resourceSnapshots, user, workspaces, type Database,
} from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { previewAction, ProviderRegistry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore, managementRef } from '@cloudpilot/secrets';
import type { ActionParams } from '@cloudpilot/shared';
import { dispatchOperations, processOperation, recoverOperations } from './operation-processor.js';

describe('durable resource operations', () => {
  let db: Database, close: () => Promise<void>;
  const registry = new ProviderRegistry();
  const adapter = new MockCloudProvider();
  registry.register(adapter);
  const store = new class extends InMemorySecretStore {
    override async getRealProviderReadiness() {
      return { ready: true, mode: 'hardened' as const, tlsEnabled: true, rootTokenProhibitedOk: true };
    }
  }();
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    await db.insert(user).values({ id: 'owner', name: 'Owner', email: 'owner@example.test' });
  }, 30000);
  afterAll(async () => close());
  async function fixture(simulation: ActionParams['simulation'] = 'normal') {
    const workspaceId = randomUUID(), accountId = randomUUID(), resourceId = randomUUID(), operationId = randomUUID();
    const externalAccountId = 'mock-sandbox-test';
    const expiresAt = new Date(Date.now()+120000);
    const identity = { workspaceId, accountId, version: 1, externalAccountId, expiresAt: expiresAt.toISOString() };
    const ref = managementRef(workspaceId, accountId);
    await store.putSecret(ref, adapter.management.issue(identity));
    await db.insert(workspaces).values({ id: workspaceId, name: 'Test', slug: workspaceId });
    await db.insert(memberships).values({ id: randomUUID(), workspaceId, userId: 'owner', role: 'owner' });
    await db.insert(cloudAccounts).values({ id: accountId, workspaceId, externalAccountId, displayName: 'Development',
      providerId: 'mock', status: 'connected', lastSyncStatus: 'succeeded', secretRef: 'unused',
      capabilities: await adapter.detectCapabilities() });
    await db.insert(accountCredentialRefs).values({ workspaceId, accountId, expiresAt, enabled: true,
      version: 1, inventoryVersion: 1, secretRef: ref });
    await db.insert(cloudResources).values({ workspaceId, id: resourceId, cloudAccountId: accountId, name: 'VM',
      kind: 'compute_instance', providerId: 'mock', externalId: 'vm', region: 'test', status: 'active' });
    const request = { resourceId, action: 'restart' as const, params: { simulation } };
    await managementTransaction(db, workspaceId, async tx => {
      const { ctx } = await resourceContext(tx, workspaceId, resourceId, 'owner');
      const preview = previewAction(adapter.management, ctx, request);
      const [row] = await tx.insert(resourceOperations).values({
        ...request, id: operationId, workspaceId, accountId, resourceName: 'VM', status: 'requested',
        preview, provider: 'mock', requestedBy: 'owner', expiresAt, credentialVersion: 1, costConfirmed: false,
        requestHash: 'hash', idempotencyKey: operationId,
      }).returning();
      await queueOperation(tx, row!, 'owner');
    });
    const job = { workspaceId, operationId };
    const process = () => processOperation(job, { db, registry, store, timeoutMs: 25 });
    const state = async () => (await db.select().from(resourceOperations).where(eq(resourceOperations.id, operationId)))[0]!;
    return { job, accountId, resourceId, process, state };
  }

  it('rejects cross-tenant delivery, serializes claims and never replays completed work', async () => {
    const t = await fixture();
    await expect(processOperation({ ...t.job, workspaceId: 'other' }, { db, store, registry })).rejects.toThrow();
    const queued = await t.state();
    await expect(managementTransaction(db, t.job.workspaceId, async tx => queueOperation(tx, queued, 'owner')))
      .rejects.toThrow('lock');
    await t.process();
    await t.process();
    expect((await t.state()).status).toBe('succeeded');
    expect(await db.select().from(resourceSnapshots).where(eq(resourceSnapshots.operationId, t.job.operationId))).toHaveLength(1);
    expect((await db.select().from(operationEvents).where(eq(operationEvents.operationId, t.job.operationId)))
      .map(e => e.status)).toEqual(['queued','running','verifying','succeeded']);
  });
  it('recovers delivery after failed publication and emits only IDs', async () => {
    const t = await fixture();
    const now = Date.now();
    await dispatchOperations(db, async () => { throw Error('Redis unavailable'); }, new Date(now+500));
    const payloads: unknown[] = [];
    await dispatchOperations(db, async p => { payloads.push(p); }, new Date(now+5000));
    expect(payloads).toContainEqual(t.job);
    await t.process();
    expect((await t.state()).status).toBe('succeeded');
  });
  it('dead-letters exhausted delivery without a mutation', async () => {
    const t = await fixture();
    for (let i = 1; i <= 5; i++) await dispatchOperations(db, async () => { throw Error(); }, new Date(Date.now()+i*60000));
    expect((await t.state()).errorCode).toBe('DELIVERY_EXHAUSTED');
    expect((await db.select().from(operationOutbox).where(eq(operationOutbox.operationId, t.job.operationId)))[0]?.dead).toBe(true);
  });
  it.each(['stale', 'role', 'rotation', 'expired', 'approval'] as const)('blocks changed %s before execution', async reason => {
    const t = await fixture();
    if (reason === 'stale') await db.update(cloudResources).set({ name: 'conflict' }).where(eq(cloudResources.id, t.resourceId));
    if (reason === 'role') await db.update(memberships).set({ role: 'viewer' }).where(eq(memberships.workspaceId, t.job.workspaceId));
    if (reason === 'rotation') await db.update(accountCredentialRefs).set({ version: 2 }).where(eq(accountCredentialRefs.accountId, t.accountId));
    if (reason === 'expired') await db.update(accountCredentialRefs).set({ expiresAt: new Date(0) }).where(eq(accountCredentialRefs.accountId, t.accountId));
    if (reason === 'approval') await db.update(resourceOperations).set({ expiresAt: new Date(0) }).where(eq(resourceOperations.id, t.job.operationId));
    await t.process();
    expect((await t.state()).status).toBe(reason === 'approval' ? 'expired' : 'failed');
    expect(await db.select().from(resourceSnapshots).where(eq(resourceSnapshots.operationId, t.job.operationId))).toHaveLength(0);
  });
  it.each(['timeout','unknown','interrupted','outage','permission_denied','rate_limited'] as const)('handles %s safely', async simulation => {
    const t = await fixture(simulation);
    await t.process();
    await t.process();
    const status = simulation === 'permission_denied' ? 'failed' : simulation === 'rate_limited' ? 'succeeded' : 'unknown';
    expect((await t.state()).status).toBe(status);
    const attempts = await db.select().from(operationAttempts).where(eq(operationAttempts.operationId, t.job.operationId));
    expect(attempts).toHaveLength(simulation === 'rate_limited' ? 3 : 1);
    expect(await db.select().from(resourceLocks).where(eq(resourceLocks.operationId, t.job.operationId)))
      .toHaveLength(status === 'unknown' ? 1 : 0);
  });
  it('keeps an unverified receipt unknown after an interruption and never retries execution', async () => {
    const t = await fixture('interrupted');
    await t.process();
    await db.update(accountCredentialRefs).set({ version: 2 }).where(eq(accountCredentialRefs.accountId, t.accountId));
    await db.update(resourceSnapshots).set({ configuration: { operationId: t.job.operationId, status: 'stopped' } })
      .where(eq(resourceSnapshots.operationId, t.job.operationId));
    await db.update(resourceOperations).set({ status: 'verifying', errorCode: 'RECONCILE_ONLY' })
      .where(eq(resourceOperations.id, t.job.operationId));
    await db.insert(operationOutbox).values(t.job);
    await t.process();
    expect((await t.state()).errorCode).toBe('VERIFICATION_MISMATCH');
    const attempts = await db.select().from(operationAttempts).where(eq(operationAttempts.operationId, t.job.operationId));
    expect(attempts.filter(a => a.phase === 'execute')).toHaveLength(1);
  });
  it('blocks execution when the role cannot verify hardened OpenBao', async () => {
    const t = await fixture();
    await processOperation(t.job, { db, registry, store: new InMemorySecretStore() });
    expect((await t.state()).errorCode).toBe('SECURE_SECRETS_REQUIRED');
  });
  it('marks a crashed worker unknown and retains its lock', async () => {
    const t = await fixture();
    await db.update(resourceOperations).set({ status: 'running', updatedAt: new Date(0) })
      .where(eq(resourceOperations.id, t.job.operationId));
    await recoverOperations(db);
    await t.process();
    expect((await t.state()).status).toBe('unknown');
    expect(await db.select().from(resourceLocks).where(eq(resourceLocks.operationId, t.job.operationId))).toHaveLength(1);
  });
});
