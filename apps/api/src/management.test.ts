import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountCredentialRefs, auditLogs, cloudAccounts, cloudResources, eq, idempotencyKeys, memberships,
  operationEvents, operationOutbox, resourceOperations, session, type Database,
} from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore, managementRef, type RealProviderReadiness } from '@cloudpilot/secrets';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { loadApiConfig } from './config.js';

describe('workspace operation security', () => {
  let db: Database, close: () => Promise<void>, app: ReturnType<typeof createApp>;
  let workspaceId: string, accountId: string, owner: string, admin: string, viewer: string;
  const resourceId = 'test-server';
  const inventoryToken = 'private-inventory-fixture';
  const store = new class extends InMemorySecretStore {
    secure = false;
    override async getRealProviderReadiness(): Promise<RealProviderReadiness> {
      return { ready: this.secure, mode: this.secure ? 'hardened' : 'dev',
        tlsEnabled: this.secure, rootTokenProhibitedOk: this.secure };
    }
  }();
  async function signup(name: string) {
    const response = await app.request('/api/auth/sign-up/email', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email: name + '@example.test', password: 'Test-Password-123!' }),
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const data = await response.json() as { user: { id: string } };
    return { cookie, id: data.user.id };
  }
  function call(path: string, data?: unknown, cookie = owner, key = randomUUID() as string) {
    return app.request('/api/workspaces/' + workspaceId + '/management' + path, {
      method: data === undefined ? 'GET' : 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(data),
    });
  }
  const preview = { action: 'stop', resourceId, params: { simulation: 'normal' } };
  const enable = { mode: 'enable', expectedVersion: 0 };
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    const config = loadApiConfig({ NODE_ENV: 'test' });
    const registry = new ProviderRegistry();
    registry.register(new MockCloudProvider());
    const auth = createAuth({ db, secret: config.BETTER_AUTH_SECRET, baseUrl: config.BETTER_AUTH_URL, trustedOrigins: config.webOrigins });
    app = createApp({ db, config, registry, auth, secretStore: store, syncQueue: {
      enqueueSync: async p => p.syncRunId, healthCheck: async () => ({ healthy: true }), close: async () => {},
    } });
    owner = (await signup('owner')).cookie;
    const headers = { Cookie: owner, 'Content-Type': 'application/json' };
    const ws = await app.request('/api/workspaces', { method: 'POST', headers, body: JSON.stringify({ name: 'Test', slug: 'test' }) });
    workspaceId = (await ws.json() as { id: string }).id;
    const connected = await app.request('/api/workspaces/' + workspaceId + '/cloud-accounts', { method: 'POST', headers,
      body: JSON.stringify({ providerId: 'mock', displayName: 'Mock test', credentials: { apiToken: inventoryToken } }) });
    expect(connected.status).toBe(201);
    accountId = (await connected.json() as { account: { id: string } }).account.id;
    await db.update(cloudAccounts).set({ status: 'connected', lastSyncStatus: 'succeeded', lastSyncedAt: new Date() });
    await db.insert(cloudResources).values({ id: resourceId, workspaceId, cloudAccountId: accountId,
      providerId: 'mock', name: 'VM', externalId: 'vm', kind: 'compute_instance', status: 'active', region: 'global' });
  }, 30000);
  afterAll(async () => close());

  it('requires hardened storage, separates credentials and rejects foreign workspaces and resources', async () => {
    expect((await call('/access/' + accountId, enable)).status).toBe(503);
    store.secure = true;
    expect((await call('/access/' + accountId, enable)).status).toBe(200);
    const [account] = await db.select().from(cloudAccounts);
    const grant = await store.getSecret(managementRef(workspaceId, accountId));
    expect(grant.token).not.toBe(inventoryToken);
    expect((await store.getSecret(account!.secretRef)).apiToken).toBe(inventoryToken);
    const outsider = await signup('outsider');
    expect((await call('/operations', undefined, outsider.cookie)).status).toBe(403);
    expect((await call('/resources/other/actions')).status).toBe(404);
    expect((await call('/preview', { ...preview, action: 'delete' })).status).toBe(403);
    expect((await call('/preview', { ...preview, action: 'create' })).status).toBe(403);
    expect((await call('/preview', { ...preview, params: { apiToken: 'forbidden' } })).status).toBe(400);
    const billboard = { ...preview, action: 'snapshot' };
    const plan = await (await call('/preview', billboard)).json() as { fingerprint: string };
    expect((await call('/operations', { ...billboard, fingerprint: plan.fingerprint, confirmed: true })).status).toBe(400);
    expect(await db.select().from(resourceOperations)).toHaveLength(0);
  });
  it('requires a fresh owner login, rejects viewer operations and prevents self approval', async () => {
    const plan = await (await call('/preview', preview)).json() as { fingerprint: string };
    await db.update(session).set({ createdAt: new Date(0) });
    expect((await call('/operations', { ...preview, fingerprint: plan.fingerprint, confirmed: true })).status).toBe(403);
    await db.update(session).set({ createdAt: new Date() });
    for (const role of ['admin','viewer']) {
      const person = await signup(role);
      await db.insert(memberships).values({ id: randomUUID(), workspaceId, userId: person.id, role });
      if (role === 'admin') admin = person.cookie;
      else viewer = person.cookie;
    }
    expect((await call('/preview', preview, viewer)).status).toBe(403);
    expect((await call('/access/' + accountId, enable, viewer)).status).toBe(403);
    const { fingerprint } = await (await call('/preview', preview)).json() as { fingerprint: string };
    const data = { ...preview, confirmed: true, fingerprint };
    const first = await call('/operations', data, owner, 'safe-key');
    expect(first.status).toBe(202);
    const { operationId } = await first.json() as { operationId: string };
    expect(await (await call('/operations', data, owner, 'safe-key')).json()).toEqual({ operationId });
    expect((await call('/operations', { ...data, action: 'restart' }, owner, 'safe-key')).status).toBe(409);
    const url = '/operations/' + operationId;
    expect((await call(url + '/approve', { fingerprint, confirmed: true })).status).toBe(403);
    expect((await call(url + '/approve', { fingerprint: '0'.repeat(64), confirmed: true }, admin)).status).toBe(409);
    expect((await call(url + '/approve', { fingerprint, confirmed: true }, admin)).status).toBe(202);
    expect(await db.select().from(operationOutbox)).toHaveLength(1);
    expect((await call(url + '/cancel', {})).status).toBe(200);
    expect(await db.select().from(operationOutbox)).toHaveLength(0);
  });
  it('invalidates stale policy decisions, expires approval and revokes access without leaking credentials', async () => {
    async function pending() {
      const { fingerprint } = await (await call('/preview', preview)).json() as { fingerprint: string };
      const created = await call('/operations', { ...preview, confirmed: true, fingerprint });
      expect(created.status).toBe(202);
      const { operationId } = await created.json() as { operationId: string };
      return { operationId, url: '/operations/' + operationId, data: { confirmed: true, fingerprint } };
    }
    const stale = await pending();
    expect((await call('/policy', { approvalMinutes: 5 })).status).toBe(200);
    expect((await call(stale.url + '/approve', stale.data, admin)).status).toBe(409);
    expect((await call(stale.url + '/reject', stale.data, admin)).status).toBe(200);
    const expired = await pending();
    await db.update(resourceOperations).set({ expiresAt: new Date(0) }).where(eq(resourceOperations.id, expired.operationId));
    expect(await (await call(expired.url + '/approve', expired.data, admin)).json()).toMatchObject({ status: 'expired' });
    const rotated = await pending();
    const ref = managementRef(workspaceId, accountId);
    const initial = await store.getSecret(ref);
    const url = '/access/' + accountId;
    expect((await call(url, { mode: 'rotate', expectedVersion: 1 })).status).toBe(200);
    expect(await (await call(rotated.url)).json()).toMatchObject({ status: 'cancelled' });
    const replacement = await store.getSecret(ref);
    expect(replacement.token).not.toEqual(initial.token);
    expect((await call(url, { mode: 'disable', expectedVersion: 2 })).status).toBe(200);
    expect((await call('/preview', preview)).status).toBe(403);
    expect((await call(url, { mode: 'revoke', expectedVersion: 3 })).status).toBe(200);
    await expect(store.getSecret(ref)).rejects.toThrow();
    const logs = await db.select().from(auditLogs);
    expect(logs.some(l => l.action === 'management.revoke')).toBe(true);
    const visible = JSON.stringify([logs, await db.select().from(accountCredentialRefs), await db.select().from(operationEvents),
      await db.select().from(idempotencyKeys), await (await call('/access')).json(), await (await call('/operations')).json()]);
    for (const token of [initial.token, replacement.token, inventoryToken]) expect(visible).not.toContain(String(token));
  });
});
