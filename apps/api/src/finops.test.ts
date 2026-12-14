import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, billingAccounts, billingMappings, memberships, type Database } from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore } from '@cloudpilot/secrets';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { loadApiConfig } from './config.js';

describe('financial scope', () => {
  let db: Database, close: () => Promise<void>, app: ReturnType<typeof createApp>;
  let ws: string, other: string, owner: string, viewer: string, operator: string;
  const accounts: string[] = [];
  const payload = { provider: 'mock', payer: 'payer-one', currency: 'USD' };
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
  const root = (workspace = ws) => 'workspaces/' + workspace + '/finops/';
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
    ws = await create('finops');
    other = await create('other');
    for (const role of ['viewer', 'operator']) {
      const member = await signup(role);
      await db.insert(memberships).values({ workspaceId: ws, id: randomUUID(), userId: member.id, role });
      if (role === 'viewer') viewer = member.cookie;
      else operator = member.cookie;
    }
    for (const id of [ws, ws, other]) {
      const res = await call('workspaces/' + id + '/cloud-accounts', {
        providerId: 'mock',
        displayName: 'Mock ' + accounts.length,
        credentials: { apiToken: 'test-private-' + accounts.length },
      });
      accounts.push(((await res.json()) as { account: { id: string } }).account.id);
    }
  }, 60000);
  afterAll(async () => close());

  it('checks every role and rejects credentials, hostile origins and live adapters', async () => {
    expect((await call(root() + 'accounts', undefined, viewer)).status).toBe(403);
    expect((await call(root() + 'accounts', undefined, operator)).status).toBe(200);
    expect((await call(root(other) + 'accounts', undefined, operator)).status).toBe(403);
    expect((await call(root() + 'accounts', payload, operator)).status).toBe(403);
    expect((await call(root() + 'budgets', {}, operator)).status).toBe(403);
    expect((await call(root() + 'accounts', payload, owner, 'https://bad.example')).status).toBe(403);
    for (const p of [
      { ...payload, apiToken: 'test-private-1' },
      { ...payload, provider: 'aws' },
    ])
      expect((await call(root() + 'accounts', p)).status).toBe(400);
  });
  it('maps two accounts to one payer and prevents duplicates, foreign assignments and secret exposure', async () => {
    const res = await call(root() + 'accounts', { ...payload, accountIds: accounts.slice(0, 2) });
    expect(res.status).toBe(202);
    const { id, runId } = (await res.json()) as { id: string; runId: string };
    expect((await call(root() + 'accounts', payload)).status).toBe(409);
    expect(
      (await call(root() + 'accounts', { ...payload, payer: 'second', accountIds: [accounts[0]] })).status,
    ).toBe(409);
    expect(
      (await call(root() + 'accounts/' + id + '/mappings', { refreshHours: 12, accountIds: [accounts[2]] }))
        .status,
    ).toBe(400);
    expect((await call(root(other) + 'accounts/' + id + '/sync', {})).status).toBe(404);
    await expect((await call(root() + 'accounts/' + id + '/sync', {})).json()).resolves.toEqual({ runId });
    expect(await db.select().from(billingAccounts)).toHaveLength(1);
    expect(await db.select().from(billingMappings)).toHaveLength(2);
    const query = 'costs?start=2025-02-01&end=2025-02-05&account=' + id;
    expect((await call(root(other) + query)).status).toBe(404);
    expect((await call(root() + query)).status).toBe(200);
    const body = await (await call(root() + 'accounts')).text();
    expect(body).not.toMatch(/test-private|secretRef|openbao|credentialVersion/);
    const logs = await db.select().from(auditLogs);
    expect(logs.some((l) => l.action === 'finance.account_created')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('test-private-');
  });
  it('rejects malformed decimals and dates without throwing or saving a rate', async () => {
    const data = { date: '2025-02-01', source: 'INR', target: 'USD', provenance: 'test' };
    for (const rate of ['1e6', 'not-a-number', '-0.1', '0.0', '0.0123456789']) {
      expect((await call(root() + 'rates', { ...data, rate })).status).toBe(400);
    }
    expect((await call(root() + 'costs?start=0000-01-01&end=0000-02-01')).status).toBe(400);
    expect((await call(root() + 'costs?start=000&end=2025-02-01')).status).toBe(400);
  });
  it('supports custom periods, scoped budgets and missing data without invented alerts', async () => {
    const budget = {
      name: 'Custom',
      scope: 'workspace',
      target: null,
      start: '2025-01-01',
      end: '2025-02-01',
      limit: '1.25',
      currency: 'USD',
    };
    expect((await call(root() + 'budgets', budget)).status).toBe(201);
    expect(
      (await call(root() + 'budgets', { ...budget, scope: 'account', target: randomUUID() })).status,
    ).toBe(404);
    expect((await call(root() + 'budgets', { ...budget, limit: '-1' })).status).toBe(400);
    expect(await (await call(root() + 'budgets')).json()).toMatchObject({
      items: [{ latest: { spent: null, reason: 'missing' } }],
      alerts: [],
    });
    expect((await call(root() + 'settings', { currency: 'INR' })).status).toBe(200);
    const fx = { source: 'USD', target: 'INR', rate: '81', date: '2025-01-02', provenance: 'manual' };
    expect((await call(root() + 'rates', fx)).status).toBe(201);
    expect((await call(root() + 'rates', fx)).status).toBe(409);
  });
});
