import { cloudAccounts, cloudResources, syncRuns, type Database } from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { CloudflareProviderAdapter } from '@cloudpilot/providers-cloudflare';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore, type RealProviderReadiness } from '@cloudpilot/secrets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { loadApiConfig } from './config.js';
import type { CloudSyncJobPayload, SyncQueueProducer } from './queue.js';

class SpySyncQueue implements SyncQueueProducer {
  readonly jobs: CloudSyncJobPayload[] = [];

  async enqueueSync(payload: CloudSyncJobPayload): Promise<string> {
    this.jobs.push(payload);
    return `job-${this.jobs.length}`;
  }

  async healthCheck() {
    return { healthy: true };
  }

  async close() {}
}

function extractCookieHeader(setCookieValues: string[]): string {
  return setCookieValues.map((c) => c.split(';')[0]).join('; ');
}

function getSetCookies(res: Response): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

describe('CloudPilot API integration', () => {
  let app: ReturnType<typeof createApp>;
  let db: Database;
  let closeDb: () => Promise<void>;
  let secretStore: InMemorySecretStore;
  let syncQueue: SpySyncQueue;

  beforeAll(async () => {
    const testDb = await createTestDatabase();
    db = testDb.db;
    closeDb = testDb.close;

    secretStore = new InMemorySecretStore();
    syncQueue = new SpySyncQueue();
    const registry = new ProviderRegistry();
    registry.register(new MockCloudProvider());
    const config = loadApiConfig({
      NODE_ENV: 'development',
      BETTER_AUTH_SECRET: 'test-only-32-byte-secret-value-123456',
      BETTER_AUTH_URL: 'http://127.0.0.1:3001',
      WEB_ORIGIN: 'http://127.0.0.1:5173',
    });

    const auth = createAuth({
      db,
      secret: config.BETTER_AUTH_SECRET,
      baseUrl: config.BETTER_AUTH_URL,
      trustedOrigins: config.webOrigins,
    });

    app = createApp({
      db,
      auth,
      secretStore,
      registry,
      syncQueue,
      config,
    });
  });

  afterAll(async () => {
    await closeDb();
  });

  async function signUpAndGetCookie(name: string, email: string, password: string) {
    const res = await app.request('http://127.0.0.1:3001/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ name, email, password }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const cookie = extractCookieHeader(getSetCookies(res));
    expect(cookie.length).toBeGreaterThan(0);
    return cookie;
  }

  it('adds a same-port loopback alias only for a local development console', () => {
    const origin = 'http://localhost:5180';
    expect(loadApiConfig({ WEB_ORIGIN: origin }).webOrigins).toEqual([
      origin,
      'http://127.0.0.1:5180',
    ]);
    const production = loadApiConfig({ NODE_ENV: 'production', WEB_ORIGIN: origin });
    expect(production.webOrigins).toEqual([origin]);
    const hostedOrigin = 'https://console.example.test';
    expect(loadApiConfig({ WEB_ORIGIN: hostedOrigin }).webOrigins).toEqual([hostedOrigin]);
  });

  it('enforces authentication, workspace isolation, RBAC, idempotency, and zero-secret persistence', async () => {
    // 1. Unauthenticated request is rejected
    const unauthRes = await app.request('http://127.0.0.1:3001/api/workspaces');
    expect(unauthRes.status).toBe(401);

    // 2. Register owner, viewer, and outsider users
    const ownerCookie = await signUpAndGetCookie('Owner User', 'owner@cloudpilot.test', 'Password123!');
    const viewerCookie = await signUpAndGetCookie('Viewer User', 'viewer@cloudpilot.test', 'Password123!');
    const outsiderCookie = await signUpAndGetCookie('Outsider User', 'outsider@cloudpilot.test', 'Password123!');

    // 3. Owner creates Workspace A
    const createWsRes = await app.request('http://127.0.0.1:3001/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Platform Core', slug: 'platform-core' }),
    });
    expect(createWsRes.status).toBe(201);
    const wsA = (await createWsRes.json()) as { id: string; role: string };
    expect(wsA.role).toBe('owner');

    // 4. Outsider cannot access Workspace A (tenant isolation)
    const outsiderAccess = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      { headers: { Cookie: outsiderCookie } },
    );
    expect(outsiderAccess.status).toBe(403);

    // 5. Owner adds Viewer User as viewer
    const addMemberRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/members`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ email: 'viewer@cloudpilot.test', role: 'viewer' }),
      },
    );
    expect(addMemberRes.status).toBe(201);

    // 6. Viewer can read resources/accounts, but is blocked from onboarding and audit logs (403)
    const viewerReadAccounts = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      { headers: { Cookie: viewerCookie } },
    );
    expect(viewerReadAccounts.status).toBe(200);

    const viewerAuditRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/audit-logs`,
      { headers: { Cookie: viewerCookie } },
    );
    expect(viewerAuditRes.status).toBe(403);

    const viewerOnboardRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
        body: JSON.stringify({
          providerId: 'mock',
          displayName: 'Denied Account',
          credentials: { apiToken: 'mock_token_123456' },
        }),
      },
    );
    expect(viewerOnboardRes.status).toBe(403);

    // 7. Invalid credentials are rejected before storing secret or DB row
    const badCredRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          providerId: 'mock',
          displayName: 'Bad Token Account',
          credentials: { apiToken: 'invalid_secret_999' },
        }),
      },
    );
    expect(badCredRes.status).toBe(400);

    // 8. Owner onboards Mock Cloud account with Idempotency-Key
    const secretToken = 'mock_super_secret_token_987654';
    const onboardPayload = {
      providerId: 'mock',
      displayName: 'Sandbox Mock 01',
      credentials: {
        apiToken: secretToken,
        environment: 'sandbox',
        scenario: 'healthy',
      },
    };

    const onboardRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-onboard-1',
          Cookie: ownerCookie,
        },
        body: JSON.stringify(onboardPayload),
      },
    );
    expect(onboardRes.status).toBe(201);
    const onboardText = await onboardRes.text();
    expect(onboardText).not.toContain(secretToken);
    expect(onboardText).not.toContain('openbao://');

    const onboardBody = JSON.parse(onboardText) as {
      account: { id: string; hasSecretRef: boolean; status: string };
      syncRun: { id: string; status: string };
    };
    expect(onboardBody.account.hasSecretRef).toBe(true);
    expect(onboardBody.account.status).toBe('syncing');

    // Verify idempotency replay and conflict
    const replayRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-onboard-1',
          Cookie: ownerCookie,
        },
        body: JSON.stringify(onboardPayload),
      },
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get('Idempotency-Replayed')).toBe('true');

    const conflictRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-onboard-1',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({ ...onboardPayload, displayName: 'Different Name' }),
      },
    );
    expect(conflictRes.status).toBe(409);

    // 9. Verify queue payload contains zero credentials and DB holds only opaque secretRef
    expect(syncQueue.jobs).toHaveLength(1);
    expect(JSON.stringify(syncQueue.jobs[0])).not.toContain(secretToken);

    const dbRows = await db.select().from(cloudAccounts);
    expect(dbRows).toHaveLength(1);
    const secretRef = dbRows[0]?.secretRef ?? '';
    expect(secretRef).toMatch(/^openbao:\/\/secret\/workspaces\//);
    await expect(secretStore.getSecret(secretRef)).resolves.toMatchObject({
      apiToken: secretToken,
    });

    // 10. Audit logs record both successful onboarding and denied RBAC attempts
    const auditRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/audit-logs`,
      { headers: { Cookie: ownerCookie } },
    );
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as { items: Array<{ action: string; outcome: string }> };
    expect(auditJson.items.some((e) => e.action === 'cloud_account.onboarded')).toBe(true);
    expect(
      auditJson.items.some((e) => e.action === 'rbac.permission_denied' && e.outcome === 'denied'),
    ).toBe(true);

    // 11. Disconnect account deletes OpenBao secret and DB row
    const deleteRes = await app.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts/${onboardBody.account.id}`,
      {
        method: 'DELETE',
        headers: { Cookie: ownerCookie },
      },
    );
    expect(deleteRes.status).toBe(200);
    await expect(secretStore.getSecret(secretRef)).rejects.toThrow();

    // 12. Real providers (Cloudflare) are disabled when hardened OpenBao is unavailable
    const cfRegistry = new ProviderRegistry();
    cfRegistry.register(new MockCloudProvider());
    const cfAccountId = '023e105f4ecef8ad9ca31a8372d0c353';
    const cfSecretToken = 'cf_api_live_mocked_token_987654321';
    cfRegistry.register(
      new CloudflareProviderAdapter({
        clientDefaults: {
          maxAttempts: 1,
          transport: async (url) => {
            const p = new URL(url).pathname;
            if (p === '/client/v4/user/tokens/verify') {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: { id: 'tok_cf', status: 'active' } }),
                { status: 200 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}`) {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: { id: cfAccountId, name: 'CF Test Org' } }),
                { status: 200 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}/r2/buckets`) {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: { buckets: [] }, result_info: {} }),
                { status: 200 },
              );
            }
            return new Response(JSON.stringify({ success: true, errors: [], result: [] }), { status: 200 });
          },
        },
      }),
    );

    const insecureConfig = loadApiConfig({
      NODE_ENV: 'test',
      BETTER_AUTH_SECRET: 'test-only-32-byte-secret-value-123456',
      BETTER_AUTH_URL: 'http://127.0.0.1:3001',
      WEB_ORIGIN: 'http://127.0.0.1:5173',
    });
    const insecureAuth = createAuth({
      db,
      secret: insecureConfig.BETTER_AUTH_SECRET,
      baseUrl: insecureConfig.BETTER_AUTH_URL,
      trustedOrigins: insecureConfig.webOrigins,
    });
    const insecureApp = createApp({
      db,
      auth: insecureAuth,
      secretStore,
      registry: cfRegistry,
      syncQueue,
      config: insecureConfig,
    });

    const providersRes = await insecureApp.request('http://127.0.0.1:3001/api/providers', {
      headers: { Cookie: ownerCookie },
    });
    expect(providersRes.status).toBe(200);
    const providersBody = (await providersRes.json()) as {
      items: Array<{ providerId: string; enabled: boolean; secretsReady?: boolean }>;
    };
    const cfDescriptor = providersBody.items.find((p) => p.providerId === 'cloudflare');
    expect(cfDescriptor?.enabled).toBe(true);
    expect(cfDescriptor?.secretsReady).toBe(false);

    const blockedCfRes = await insecureApp.request(
      `http://127.0.0.1:3001/api/workspaces/${wsA.id}/cloud-accounts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-cf-blocked',
          Cookie: ownerCookie,
        },
        body: JSON.stringify({
          providerId: 'cloudflare',
          displayName: 'Blocked CF',
          credentials: {
            accountId: cfAccountId,
            tokenType: 'user',
            apiToken: cfSecretToken,
          },
        }),
      },
    );
    expect(blockedCfRes.status).toBe(503);
  });

  describe('Cloudflare fixture', () => {
    let cfDbSetup: Awaited<ReturnType<typeof createTestDatabase>>;
    // Migration and WASM initialization belong to the fixture, outside the request test's deadline.
    beforeAll(async () => {
      cfDbSetup = await createTestDatabase();
    }, 30000);
    afterAll(async () => { await cfDbSetup?.close(); });

    it('supports Cloudflare onboarding, validation, credential rotation reconnect, resource filtering, and disconnect under hardened secrets', async () => {
      class HardenedTestSecretStore extends InMemorySecretStore {
        override async getRealProviderReadiness(): Promise<RealProviderReadiness> {
          return {
            ready: true,
            mode: 'hardened',
            tlsEnabled: true,
            rootTokenProhibitedOk: true,
          };
        }
      }

      const hardenedStore = new HardenedTestSecretStore();
      const cfQueue = new SpySyncQueue();
      const cfRegistry = new ProviderRegistry();
      cfRegistry.register(new MockCloudProvider());
      const cfAccountId = '11223344556677889900aabbccddeeff';
      const tokenV1 = 'cf_token_initial_secret_v1_987654';
      const tokenV2 = 'cf_token_rotated_secret_v2_987654';

      cfRegistry.register(
        new CloudflareProviderAdapter({
          clientDefaults: {
            maxAttempts: 1,
            transport: async (url) => {
              const p = new URL(url).pathname;
              if (p === '/client/v4/user/tokens/verify') {
                return new Response(
                  JSON.stringify({ success: true, errors: [], result: { id: 'tok_u1', status: 'active' } }),
                  { status: 200 },
                );
              }
              if (p === `/client/v4/accounts/${cfAccountId}`) {
                return new Response(
                  JSON.stringify({ success: true, errors: [], result: { id: cfAccountId, name: 'Hardened CF Org' } }),
                  { status: 200 },
                );
              }
              if (p === `/client/v4/accounts/${cfAccountId}/r2/buckets`) {
                return new Response(
                  JSON.stringify({ success: true, errors: [], result: { buckets: [] }, result_info: {} }),
                  { status: 200 },
                );
              }
              return new Response(JSON.stringify({ success: true, errors: [], result: [] }), { status: 200 });
            },
          },
        }),
      );

      const cfg = loadApiConfig({
        NODE_ENV: 'test',
        BETTER_AUTH_SECRET: 'test-only-32-byte-secret-value-123456',
        BETTER_AUTH_URL: 'http://127.0.0.1:3001',
        WEB_ORIGIN: 'http://127.0.0.1:5173',
      });
      const auth = createAuth({
        db: cfDbSetup.db,
        secret: cfg.BETTER_AUTH_SECRET,
        baseUrl: cfg.BETTER_AUTH_URL,
        trustedOrigins: cfg.webOrigins,
      });
      const cfApp = createApp({
        db: cfDbSetup.db,
        auth,
        secretStore: hardenedStore,
        registry: cfRegistry,
        syncQueue: cfQueue,
        config: cfg,
      });

      const signUpRes = await cfApp.request('http://127.0.0.1:3001/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'CF Owner',
          email: 'cf-owner@example.com',
          password: 'Password12345!',
        }),
      });
      const cookie = extractCookieHeader(getSetCookies(signUpRes));

      const wsRes = await cfApp.request('http://127.0.0.1:3001/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'CF Workspace', slug: 'cf-workspace' }),
      });
      expect(wsRes.status).toBe(201);
      const workspace = (await wsRes.json()) as { id: string; role: string };

      const outsiderRes = await cfApp.request('http://127.0.0.1:3001/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Other Tenant',
          email: 'other-tenant@example.com',
          password: 'Password12345!',
        }),
      });
      const outsiderCookie = extractCookieHeader(getSetCookies(outsiderRes));

      const onboardRes = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/cloud-accounts`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': 'cf-onboard-1',
            Cookie: cookie,
          },
          body: JSON.stringify({
            providerId: 'cloudflare',
            displayName: 'Cloudflare Production',
            credentials: {
              accountId: cfAccountId,
              tokenType: 'user',
              apiToken: tokenV1,
            },
          }),
        },
      );
      expect(onboardRes.status).toBe(201);
      const onboardJson = (await onboardRes.json()) as {
        account: { id: string; credentialVersion: number; scopeStatuses: unknown[] };
      };
      expect(onboardJson.account.credentialVersion).toBe(1);
      expect(onboardJson.account.scopeStatuses.length).toBeGreaterThan(0);

      // A probe does not represent the full inventory, even after credential rotation.
      const lastDiscovery = new Date().toISOString();
      const [connected] = await cfDbSetup.db.select().from(cloudAccounts);
      await cfDbSetup.db.update(cloudAccounts).set({
        scopeStatuses: connected!.scopeStatuses.map((scope) => scope.scopeKey === 'zones'
          ? { ...scope, resourceCount: 1, lastSyncedAt: lastDiscovery, stale: true }
          : scope),
      });

      // Seed two resource types to verify API provider/type filtering
      await cfDbSetup.db.insert(cloudResources).values([
        {
          id: 'res_cf_zone',
          workspaceId: workspace.id,
          cloudAccountId: onboardJson.account.id,
          providerId: 'cloudflare',
          externalId: `cf:${cfAccountId}:zone:z1`,
          kind: 'dns_zone',
          providerResourceType: 'cloudflare.zone',
          scopeKey: 'zones',
          name: 'example.org',
          region: 'global',
          status: 'active',
          tags: {},
          metadata: {},
        },
        {
          id: 'res_cf_dns',
          workspaceId: workspace.id,
          cloudAccountId: onboardJson.account.id,
          providerId: 'cloudflare',
          externalId: `cf:${cfAccountId}:dns:z1:d1`,
          kind: 'network',
          providerResourceType: 'cloudflare.dns_record',
          parentExternalId: `cf:${cfAccountId}:zone:z1`,
          scopeKey: 'dns_records',
          name: 'www.example.org (A)',
          region: 'global',
          status: 'active',
          tags: { tier: 'prod' },
          metadata: { zoneName: 'example.org', contentPreview: 'sensitive-old-value' },
        },
      ]);

      const filteredRes = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/resources?providerId=cloudflare&providerResourceType=cloudflare.dns_record`,
        { headers: { Cookie: cookie } },
      );
      expect(filteredRes.status).toBe(200);
      const filteredBody = (await filteredRes.json()) as {
        items: Array<{ providerResourceType: string; parentExternalId: string }>;
      };
      expect(filteredBody.items).toHaveLength(1);
      expect(filteredBody.items[0]?.parentExternalId).toBe(`cf:${cfAccountId}:zone:z1`);

      const base = `http://127.0.0.1:3001/api/workspaces/${workspace.id}`;
      const summary = await cfApp.request(`${base}/inventory-summary`, { headers: { Cookie: cookie } });
      expect(summary.status).toBe(200);
      expect(await summary.json()).toMatchObject({ items: [{ count: 1 }, { count: 1 }] });
      const byTag = await cfApp.request(
        `${base}/resources?search=Production&region=global&tag=tier%3Dprod&sort=name&limit=1`,
        { headers: { Cookie: cookie } },
      );
      const result = await byTag.json();
      expect(result).toMatchObject({ totalCount: 1, items: [{ id: 'res_cf_dns',
        consoleUrl: `https://dash.cloudflare.com/${cfAccountId}/example.org/dns/records` }] });
      expect(JSON.stringify(result)).not.toContain('sensitive-old-value');

      // Validate the account through the mocked transport
      const validateRes = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/cloud-accounts/${onboardJson.account.id}/validate`,
        { method: 'POST', headers: { Cookie: cookie } },
      );
      expect(validateRes.status).toBe(200);
      const previousDiscovery = { scopeKey: 'zones', resourceCount: 1, lastSyncedAt: lastDiscovery, stale: true };
      expect((await cfDbSetup.db.select().from(cloudAccounts))[0]?.scopeStatuses)
        .toContainEqual(expect.objectContaining(previousDiscovery));

      // Rotate token cleanly -> credentialVersion becomes 2 and previous queued sync is superseded
      const reconnectRes = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/cloud-accounts/${onboardJson.account.id}/reconnect`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            credentials: {
              accountId: cfAccountId,
              tokenType: 'user',
              apiToken: tokenV2,
            },
          }),
        },
      );
      expect(reconnectRes.status).toBe(200);
      const reconnectJson = (await reconnectRes.json()) as {
        account: { credentialVersion: number };
      };
      expect(reconnectJson.account.credentialVersion).toBe(2);
      const runs = await cfDbSetup.db.select().from(syncRuns);
      expect(runs.some((r) => r.errorCode === 'SUPERSEDED_BY_ROTATION')).toBe(true);

      const persisted = await cfDbSetup.db.select().from(cloudAccounts);
      expect(persisted[0]?.scopeStatuses).toContainEqual(expect.objectContaining(previousDiscovery));
      const visible = JSON.stringify([persisted, cfQueue.jobs, reconnectJson, onboardJson]);
      expect(visible).not.toContain(tokenV1);
      expect(visible).not.toContain(tokenV2);
      await expect(hardenedStore.getSecret(persisted[0]!.secretRef)).resolves.toMatchObject({ apiToken: tokenV2 });

      // Cross-workspace outsider cannot inspect or reconnect Cloudflare account
      const blockedCrossTenant = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/resources?providerId=cloudflare`,
        { headers: { Cookie: outsiderCookie } },
      );
      expect(blockedCrossTenant.status).toBe(403);

      const foreignUpdate = await cfApp.request(`${base}/cloud-accounts/${onboardJson.account.id}/reconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: outsiderCookie },
        body: JSON.stringify({ credentials: { accountId: cfAccountId, tokenType: 'user', apiToken: tokenV1 } }),
      });
      expect(foreignUpdate.status).toBe(403);

      // Disconnect cleans up account & secret
      const delRes = await cfApp.request(
        `http://127.0.0.1:3001/api/workspaces/${workspace.id}/cloud-accounts/${onboardJson.account.id}`,
        { method: 'DELETE', headers: { Cookie: cookie } },
      );
      expect(delRes.status).toBe(200);
      await expect(hardenedStore.getSecret(persisted[0]!.secretRef)).rejects.toThrow();
      expect(await cfDbSetup.db.select().from(cloudResources)).toHaveLength(0);
    });
  });
});
