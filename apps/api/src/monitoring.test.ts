import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudAccounts, cloudResources, memberships, type Database } from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore } from '@cloudpilot/secrets';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { loadApiConfig } from './config.js';

describe('monitoring scope', () => {
  let db: Database, close: () => Promise<void>, app: ReturnType<typeof createApp>;
  let ws: string, other: string, owner: string, viewer: string, operator: string;
  const resourceId = randomUUID();
  function call(path: string, data?: unknown, cookie = owner, origin?: string) {
    return app.request('/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      body: JSON.stringify(data),
      headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    });
  }
  async function signup(name: string) {
    const response = await call(
      'auth/sign-up/email',
      { name, email: name + '@example.test', password: 'LocalTestPassword!' },
      '',
    );
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const { user } = (await response.json()) as { user: { id: string } };
    return { cookie, id: user.id };
  }
  const root = (workspace = ws) => 'workspaces/' + workspace + '/monitoring/';
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    const config = loadApiConfig({ NODE_ENV: 'test' });
    const registry = new ProviderRegistry();
    registry.register(new MockCloudProvider());
    const auth = createAuth({
      db,
      secret: config.BETTER_AUTH_SECRET,
      baseUrl: config.BETTER_AUTH_URL,
      trustedOrigins: config.webOrigins,
    });
    app = createApp({
      config,
      db,
      auth,
      registry,
      secretStore: new InMemorySecretStore(),
      syncQueue: {
        enqueueSync: async (p) => p.syncRunId,
        healthCheck: async () => ({ healthy: true }),
        close: async () => {},
      },
    });
    owner = (await signup('owner')).cookie;
    const create = async (name: string) =>
      ((await (await call('workspaces', { name, slug: name })).json()) as { id: string }).id;
    ws = await create('monitoring');
    other = await create('other');
    for (const role of ['viewer', 'operator']) {
      const member = await signup(role);
      await db.insert(memberships).values({ workspaceId: ws, id: randomUUID(), userId: member.id, role });
      if (role === 'viewer') viewer = member.cookie;
      else operator = member.cookie;
    }

    const cloudAccountId = randomUUID();
    await db
      .insert(cloudAccounts)
      .values({
        id: cloudAccountId,
        workspaceId: ws,
        providerId: 'mock',
        displayName: 'Demo',
        externalAccountId: 'test-private-account',
        secretRef: 'test-private-ref',
        capabilities: await new MockCloudProvider().detectCapabilities(),
      });
    await db
      .insert(cloudResources)
      .values({
        id: resourceId,
        workspaceId: ws,
        providerId: 'mock',
        cloudAccountId,
        externalId: 'test-private-resource',
        kind: 'compute_instance',
        name: 'Test VM',
        region: 'local',
        status: 'active',
      });
  }, 60000);
  afterAll(async () => close());
  it('distinguishes read, refresh and configuration permissions and rejects cross-origin writes', async () => {
    expect((await call(root() + 'summary', undefined, viewer)).status).toBe(200);
    expect((await call(root(other) + 'summary', undefined, operator)).status).toBe(403);
    expect((await call(root() + 'targets', { resourceId }, operator)).status).toBe(403);
    expect((await call(root() + 'rules', {}, viewer)).status).toBe(403);
    expect((await call(root() + 'targets', { resourceId }, owner, 'https://bad.example')).status).toBe(403);
    expect((await call(root() + 'targets', { resourceId, token: 'test-private' })).status).toBe(400);
    expect(
      (await call(root() + 'uptime', { origin: 'http://169.254.169.254', expected: 200, timeout: 1000 }))
        .status,
    ).toBe(403);
  });
  it('enforces tenant boundaries, strict series limits, deduplication and field redaction', async () => {
    expect((await call(root(other) + 'targets', { resourceId })).status).toBe(404);
    const created = await call(root() + 'targets', { resourceId });
    expect(created.status).toBe(202);
    const { targetId, runId } = (await created.json()) as { targetId: string; runId: string };
    const path = 'targets/' + targetId + '/';
    expect((await call(root() + 'targets', { resourceId })).status).toBe(409);
    expect((await call(root() + path + 'collect', {}, viewer)).status).toBe(403);
    await expect((await call(root() + path + 'collect', {}, operator)).json()).resolves.toEqual({ runId });
    expect((await call(root(other) + path + 'series')).status).toBe(404);
    expect((await call(root(other) + path + 'settings', { enabled: false, interval: 300 })).status).toBe(404);
    expect((await call(root(other) + 'rules', { targetId, kind: 'cpu' })).status).toBe(404);
    expect((await call(root() + 'rules', { targetId, kind: 'endpoint' })).status).toBe(400);
    for (const q of ['limit=241', 'hours=169', 'limit=-1', 'query=up', 'hours=0']) {
      expect((await call(root() + path + 'series?' + q)).status).toBe(400);
    }
    expect((await call(root() + path + 'series?hours=168&limit=240')).status).toBe(200);
    const response = await call(root() + 'summary');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).not.toMatch(/test-private|credentialVersion|secretRef/);
    expect(await (await call(root(other) + 'summary')).text()).not.toContain(targetId);
    expect((await call(root() + path + 'settings', { enabled: false, interval: 300 })).status).toBe(200);
    expect((await call(root() + path + 'collect', {})).status).toBe(409);
  });
});
