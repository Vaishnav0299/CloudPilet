import { ProviderError, reconcileInventory, type ExistingInventoryRecord } from '@cloudpilot/provider-core';
import { describe, expect, it } from 'vitest';
import {
  CloudflareApiClient,
  CloudflareProviderAdapter,
  CLOUDFLARE_API_BASE_URL,
  type CloudflareHttpTransport,
} from './index.js';

const ACC_A = '023e105f4ecef8ad9ca31a8372d0c353';
const ACC_B = 'f1e2d3c4b5a69788796a5b4c3d2e1f00';
const SECRET_TOKEN_A = 'cf_user_secret_token_alpha_123456';
const SECRET_TOKEN_B = 'cf_acct_secret_token_beta_789012';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function createFastAdapter(transport: CloudflareHttpTransport, logs: unknown[] = []) {
  return new CloudflareProviderAdapter({
    clientDefaults: {
      transport,
      maxAttempts: 3,
      baseDelayMs: 5,
      maxDelayMs: 20,
      jitterRatio: 0,
      sleep: async () => {},
      logger: (level, message, meta) => logs.push({ level, message, meta }),
    },
  });
}

describe('CloudflareProviderAdapter and CloudflareApiClient', () => {
  it('validates user-owned token and account access, mapping sanitized capabilities', async () => {
    const requestedUrls: string[] = [];
    const adapter = createFastAdapter(async (url, init) => {
      requestedUrls.push(url);
      expect(url.startsWith(CLOUDFLARE_API_BASE_URL)).toBe(true);
      expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${SECRET_TOKEN_A}`);

      const parsed = new URL(url);
      if (parsed.pathname === '/client/v4/user/tokens/verify') {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok_u1', status: 'active' } });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_A}`) {
        return jsonResponse({
          success: true,
          errors: [],
          result: { id: ACC_A, name: 'Acme Cloudflare Org', type: 'standard', settings: { enforce_twofactor: true } },
        });
      }
      if (parsed.pathname === '/client/v4/zones') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'zone_1', name: 'example.com', status: 'active', paused: false }],
          result_info: { page: 1, per_page: 1, total_pages: 1, total_count: 1 },
        });
      }
      if (parsed.pathname === '/client/v4/zones/zone_1/dns_records') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'dns_1', name: 'www.example.com', type: 'A', content: '203.0.113.10', proxied: true }],
          result_info: { page: 1, per_page: 1, total_pages: 1, total_count: 1 },
        });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_A}/workers/scripts`) {
        return jsonResponse({ success: true, errors: [], result: [{ id: 'edge-router' }] });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_A}/pages/projects`) {
        expect(Number(parsed.searchParams.get('per_page'))).toBeLessThanOrEqual(10);
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'pg_1', name: 'docs-site', subdomain: 'docs-site.pages.dev' }],
          result_info: { page: 1, per_page: 1, total_pages: 1, total_count: 1 },
        });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_A}/r2/buckets`) {
        return jsonResponse({
          success: true,
          errors: [],
          result: { buckets: [{ name: 'assets-prod', location: 'WNAM' }] },
          result_info: {},
        });
      }
      return jsonResponse({ success: false, errors: [{ code: 9999, message: 'Unexpected test path' }] }, 404);
    });

    const validated = await adapter.validateCredentials({
      accountId: ACC_A.toUpperCase(),
      tokenType: 'user',
      apiToken: SECRET_TOKEN_A,
    });

    expect(validated.externalAccountId).toBe(ACC_A);
    expect(validated.accountLabel).toBe('Acme Cloudflare Org');
    expect(validated.capabilities.readOnlyVerified).toBe(true);
    expect(validated.capabilities.mutationsSupported).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/user/tokens/verify'))).toBe(true);
    expect(JSON.stringify(validated)).not.toContain(SECRET_TOKEN_A);
  });

  it('validates account-owned token via /accounts/{account_id}/tokens/verify', async () => {
    const paths: string[] = [];
    const adapter = createFastAdapter(async (url) => {
      const parsed = new URL(url);
      paths.push(parsed.pathname);
      if (parsed.pathname === `/client/v4/accounts/${ACC_B}/tokens/verify`) {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok_acc_1', status: 'active' } });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_B}`) {
        return jsonResponse({ success: true, errors: [], result: { id: ACC_B, name: 'Beta Org' } });
      }
      if (parsed.pathname === `/client/v4/accounts/${ACC_B}/r2/buckets`) {
        return jsonResponse({ success: true, errors: [], result: { buckets: [] }, result_info: {} });
      }
      return jsonResponse({ success: true, errors: [], result: [] });
    });

    const validated = await adapter.validateCredentials({
      accountId: ACC_B,
      tokenType: 'account',
      apiToken: SECRET_TOKEN_B,
    });

    expect(validated.externalAccountId).toBe(ACC_B);
    expect(paths).toContain(`/client/v4/accounts/${ACC_B}/tokens/verify`);
    expect(paths).toContain(`/client/v4/accounts/${ACC_B}`);
  });

  it('rejects expired/invalid tokens, wrong account ID, and bad schema inputs cleanly', async () => {
    const expiredAdapter = createFastAdapter(async () =>
      jsonResponse({ success: true, errors: [], result: { id: 'tok_old', status: 'expired' } }),
    );
    await expect(
      expiredAdapter.validateCredentials({ accountId: ACC_A, tokenType: 'user', apiToken: SECRET_TOKEN_A }),
    ).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    const unauthorizedAdapter = createFastAdapter(async () =>
      jsonResponse({ success: false, errors: [{ code: 10000, message: `Authentication error ${SECRET_TOKEN_A}` }] }, 401),
    );
    await unauthorizedAdapter
      .validateCredentials({ accountId: ACC_A, tokenType: 'user', apiToken: SECRET_TOKEN_A })
      .then(
        () => {
          throw new Error('Expected failure');
        },
        (err: unknown) => {
          expect(err).toBeInstanceOf(ProviderError);
          expect((err as ProviderError).code).toBe('AUTH_FAILED');
          expect((err as ProviderError).message).not.toContain(SECRET_TOKEN_A);
        },
      );

    const wrongAccountAdapter = createFastAdapter(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/client/v4/user/tokens/verify') {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok_u1', status: 'active' } });
      }
      return jsonResponse({ success: false, errors: [{ code: 7003, message: 'Account not found' }] }, 404);
    });
    await expect(
      wrongAccountAdapter.validateCredentials({ accountId: ACC_B, tokenType: 'user', apiToken: SECRET_TOKEN_A }),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });

    await expect(
      wrongAccountAdapter.validateCredentials({ accountId: 'not-a-valid-hex-id', tokenType: 'user', apiToken: SECRET_TOKEN_A }),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });

  it('discovers multi-page zones/dns/pages and cursor-paginated r2 buckets while stripping secrets', async () => {
    const adapter = createFastAdapter(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/client/v4/user/tokens/verify') {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok', status: 'active' } });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}`) {
        return jsonResponse({ success: true, errors: [], result: { id: ACC_A, name: 'Acme Org' } });
      }
      if (u.pathname === '/client/v4/zones') {
        const page = Number(u.searchParams.get('page') ?? '1');
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: `z_${page}`, name: `zone-${page}.example.net`, status: 'active', paused: false }],
          result_info: { page, per_page: 50, total_pages: 2, total_count: 2 },
        });
      }
      if (u.pathname === '/client/v4/zones/z_1/dns_records') {
        const page = Number(u.searchParams.get('page') ?? '1');
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: `r1_${page}`, name: `host${page}.zone-1.example.net`, type: 'A', content: '198.51.100.1' }],
          result_info: { page, per_page: 100, total_pages: 2, total_count: 2 },
        });
      }
      if (u.pathname === '/client/v4/zones/z_2/dns_records') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'r2_1', name: 'api.zone-2.example.net', type: 'CNAME', content: 'edge.example.net' }],
          result_info: { page: 1, per_page: 100, total_pages: 1, total_count: 1 },
        });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/workers/scripts`) {
        return jsonResponse({
          success: true,
          errors: [],
          result: [
            { id: 'worker-auth', tag: 'tag-1', handlers: ['fetch'], usage_model: 'bundled' },
            { id: 'worker-auth', tag: 'tag-1', handlers: ['fetch'], usage_model: 'bundled' }, // upstream dup
          ],
        });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/pages/projects`) {
        const page = Number(u.searchParams.get('page') ?? '1');
        expect(Number(u.searchParams.get('per_page'))).toBe(10);
        return jsonResponse({
          success: true,
          errors: [],
          result: [
            {
              id: `pg_${page}`,
              name: `web-${page}`,
              subdomain: `web-${page}.pages.dev`,
              // Must be discarded by allowlist sanitizer!
              deployment_configs: { production: { env_vars: { SECRET_KEY: 'never-store-env' } } },
            },
          ],
          result_info: { page, per_page: 10, total_pages: 2, total_count: 2 },
        });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/r2/buckets`) {
        const cursor = u.searchParams.get('cursor');
        if (!cursor) {
          return jsonResponse({
            success: true,
            errors: [],
            result: { buckets: [{ name: 'bucket-page-1', location: 'EEUR' }] },
            result_info: { cursor: 'cursor-page-2', per_page: 50 },
          });
        }
        return jsonResponse({
          success: true,
          errors: [],
          result: { buckets: [{ name: 'bucket-page-2', location: 'WNAM' }] },
          result_info: {},
        });
      }
      if (['d1/database', 'storage/kv/namespaces', 'cfd_tunnel', 'queues'].some((route) =>
        u.pathname === `/client/v4/accounts/${ACC_A}/${route}`)) {
        return jsonResponse({ success: true, result: [] });
      }
      return jsonResponse({ success: false, errors: [] }, 404);
    });

    const resultA = await adapter.discoverScopedResources({
      accountId: ACC_A,
      tokenType: 'user',
      apiToken: SECRET_TOKEN_A,
    });
    const resultB = await adapter.discoverScopedResources({
      accountId: ACC_A,
      tokenType: 'user',
      apiToken: SECRET_TOKEN_B, // rotated token!
    });

    const resourcesA = resultA.scopes.flatMap((s) => s.resources);
    const resourcesB = resultB.scopes.flatMap((s) => s.resources);

    expect(resultA.scopes.every((s) => s.status === 'authorized')).toBe(true);
    expect(resourcesA.some((r) => r.providerResourceType === 'cloudflare.zone')).toBe(true);
    const dnsRec = resourcesA.find((r) => r.providerResourceType === 'cloudflare.dns_record');
    expect(dnsRec?.parentExternalId).toBe(`cf:${ACC_A}:zone:z_1`);
    expect(resourcesA.filter((r) => r.providerResourceType === 'cloudflare.r2_bucket')).toHaveLength(2);
    expect(resourcesA.filter((r) => r.providerResourceType === 'cloudflare.pages_project')).toHaveLength(2);
    expect(JSON.stringify(resourcesA)).not.toContain('never-store-env');
    expect(JSON.stringify(resourcesA)).not.toContain(SECRET_TOKEN_A);

    // Identity stability after token rotation
    expect(resourcesA.map((r) => r.externalId)).toEqual(resourcesB.map((r) => r.externalId));

    // Duplicate prevention and cross-account isolation
    const isolatedAccBResource = {
      ...resourcesA[0]!,
      externalId: resourcesA[0]!.externalId.replace(ACC_A, ACC_B),
    };
    expect(isolatedAccBResource.externalId).not.toBe(resourcesA[0]!.externalId);

    const recon = reconcileInventory([], resourcesA);
    expect(recon.summary.created).toBe(resourcesA.length - 1); // deduped duplicate worker-auth!
  });

  it('reads only metadata from D1, KV, active tunnels and queues, including count-based pagination', async () => {
    const paths: string[] = [];
    const adapter = createFastAdapter(async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      paths.push(pathname);
      if (init.method !== 'GET' || init.redirect !== 'error') throw new Error('Unsafe transport');
      const page = Number(searchParams.get('page'));
      const prefix = `/client/v4/accounts/${ACC_A}`;
      const ok = (result: unknown) => jsonResponse({ success: true, result });
      if (pathname.endsWith('/tokens/verify')) return ok({ id: 'token', status: 'active' });
      if (pathname === prefix) return ok({ id: ACC_A, name: 'Example' });
      if (pathname === prefix + '/d1/database') return jsonResponse({
        success: true, result: [{ uuid: 'db-' + page, name: 'Database ' + page, rows: 'private-value' }],
        result_info: { page, per_page: 1, total_count: 2 },
      });
      if (pathname === prefix + '/storage/kv/namespaces') return ok([
        { id: 'kv-1', title: 'Names', values: 'private-value' },
      ]);
      if (pathname === prefix + '/cfd_tunnel' && searchParams.get('is_deleted') === 'false') return ok([
        { id: 't1', name: 'Edge', status: 'healthy', connections: ['private-value'] },
        { id: 't2', name: 'Private', status: 'unrecognized', account_tag: ACC_A },
      ]);
      if (pathname === prefix + '/queues') return ok([
        { queue_id: 'q1', queue_name: 'Jobs', settings: { delivery_paused: true }, consumers: ['private-value'] },
      ]);
      if (pathname.endsWith('/r2/buckets')) return ok({ buckets: [] });
      return ok([]);
    });
    const run = await adapter.discoverScopedResources({ accountId: ACC_A, apiToken: SECRET_TOKEN_A });
    const resources = run.scopes.flatMap((scope) => scope.resources);
    expect(resources.map((item) => item.externalId)).toEqual(
      ['d1:db-1', 'd1:db-2', 'kv:kv-1', 'tunnel:t1', 'tunnel:t2', 'queue:q1'].map((id) => `cf:${ACC_A}:${id}`),
    );
    expect(resources.map((item) => item.status)).toEqual(['unknown', 'unknown', 'unknown', 'active', 'unknown', 'stopped']);
    expect(JSON.stringify(run)).not.toContain('private-value');
    expect(paths).toHaveLength(11);
  });

  it('rejects foreign account data, malformed pagination and repeated R2 cursors', async () => {
    const client = new CloudflareApiClient({
      apiToken: SECRET_TOKEN_A,
      transport: async (url) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/zones')) return jsonResponse({
          success: true, result: [{ id: 'zone', name: 'invalid.example', account: { id: ACC_B } }],
        });
        if (path.endsWith('/r2/buckets')) return jsonResponse({
          success: true, result: { buckets: [{ name: 'bucket' }] }, result_info: { cursor: 'loop' },
        });
        if (path.endsWith('/d1/database')) return jsonResponse({
          success: true, result: [], result_info: { total_count: 1 },
        });
        return jsonResponse({ success: true, result: { id: ACC_B, name: 'Other' } });
      },
    });
    await expect(client.getAccount(ACC_A)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(client.listAllZones(ACC_A)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(client.listDatabases(ACC_A)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(client.listAllR2Buckets(ACC_A)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('redacts tokens echoed in metadata, network logs and errors', async () => {
    const logs: unknown[] = [];
    const adapter = createFastAdapter(async (url) => {
      if (url.endsWith('/tokens/verify')) return jsonResponse({ success: true, result: { id: 'id', status: 'active' } });
      if (url.endsWith(ACC_A)) return jsonResponse({ success: true, result: { id: ACC_A, name: SECRET_TOKEN_A } });
      throw new Error(SECRET_TOKEN_A);
    }, logs);
    const run = await adapter.discoverScopedResources({ accountId: ACC_A, apiToken: SECRET_TOKEN_A });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify([logs, run])).not.toContain(SECRET_TOKEN_A);
    expect(run.scopes.find((scope) => scope.scopeKey === 'd1')?.status).toBe('temporarily_unavailable');
  });

  it('handles HTTP 429 Retry-After, 5xx retries, timeouts, and malformed JSON responses', async () => {
    let attempts = 0;
    const retrySleepMs: number[] = [];

    const retryClient = new CloudflareApiClient({
      apiToken: SECRET_TOKEN_A,
      maxAttempts: 3,
      baseDelayMs: 10,
      maxDelayMs: 5000,
      jitterRatio: 0,
      sleep: async (ms) => {
        retrySleepMs.push(ms);
      },
      transport: async () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { success: false, errors: [{ code: 10100, message: 'Rate limited' }] },
            429,
            { 'Retry-After': '2' },
          );
        }
        if (attempts === 2) {
          return jsonResponse({ success: false, errors: [] }, 503);
        }
        return jsonResponse({ success: true, errors: [], result: { id: ACC_A, name: 'Recovered' } });
      },
    });

    const acc = await retryClient.getAccount(ACC_A);
    expect(acc.name).toBe('Recovered');
    expect(attempts).toBe(3);
    expect(retrySleepMs[0]).toBe(2000);

    // Timeout
    const timeoutClient = new CloudflareApiClient({
      apiToken: SECRET_TOKEN_A,
      maxAttempts: 1,
      timeoutMs: 25,
      transport: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });
    await expect(timeoutClient.getAccount(ACC_A)).rejects.toMatchObject({ code: 'UNAVAILABLE', retryable: true });

    // Malformed non-JSON
    const badJsonClient = new CloudflareApiClient({
      apiToken: SECRET_TOKEN_A,
      maxAttempts: 1,
      transport: async () => new Response('<html>bad gateway</html>', { status: 200 }),
    });
    await expect(badJsonClient.getAccount(ACC_A)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('isolates partial service permission denied / unsupported failures and avoids false deletion', async () => {
    const adapter = createFastAdapter(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/client/v4/user/tokens/verify') {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok', status: 'active' } });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}`) {
        return jsonResponse({ success: true, errors: [], result: { id: ACC_A, name: 'Partial Org' } });
      }
      if (u.pathname === '/client/v4/zones') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'z_keep', name: 'keep.com', status: 'active', paused: false }],
          result_info: { page: 1, per_page: 50, total_pages: 1, total_count: 1 },
        });
      }
      if (u.pathname === '/client/v4/zones/z_keep/dns_records') {
        return jsonResponse(
          { success: false, errors: [{ code: 9109, message: 'Unauthorized to access DNS' }] },
          403,
        );
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/workers/scripts`) {
        return jsonResponse({ success: true, errors: [], result: [{ id: 'worker-live' }] });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/pages/projects`) {
        return jsonResponse({ success: false, errors: [] }, 502);
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/r2/buckets`) {
        return jsonResponse(
          { success: false, errors: [{ code: 10042, message: 'Please enable R2 in dashboard' }] },
          400,
        );
      }
      return jsonResponse({ success: false, errors: [] }, 404);
    });

    const scoped = await adapter.discoverScopedResources({
      accountId: ACC_A,
      tokenType: 'user',
      apiToken: SECRET_TOKEN_A,
    });

    const byKey = new Map(scoped.scopes.map((s) => [s.scopeKey, s]));
    expect(byKey.get('zones')?.status).toBe('authorized');
    expect(byKey.get('dns_records')?.status).toBe('permission_denied');
    expect(byKey.get('workers')?.status).toBe('authorized');
    expect(byKey.get('pages')?.status).toBe('temporarily_unavailable');
    expect(byKey.get('r2_buckets')?.status).toBe('unsupported');

    const completedScopes = new Set(
      scoped.scopes.filter((s) => s.status === 'authorized').map((s) => s.scopeKey),
    );
    const existingRows: ExistingInventoryRecord[] = [
      {
        id: 'row_zone_old',
        externalId: `cf:${ACC_A}:zone:z_removed`,
        kind: 'dns_zone',
        name: 'removed.com',
        region: 'global',
        status: 'active',
        tags: {},
        metadata: {},
        deletedAt: null,
        scopeKey: 'zones',
      },
      {
        id: 'row_dns_existing',
        externalId: `cf:${ACC_A}:dns:z_keep:dns_old`,
        kind: 'network',
        name: 'www.keep.com (A)',
        region: 'global',
        status: 'active',
        tags: {},
        metadata: {},
        deletedAt: null,
        scopeKey: 'dns_records',
      },
      {
        id: 'row_pages_existing',
        externalId: `cf:${ACC_A}:pages:pg_old`,
        kind: 'serverless_function',
        name: 'docs',
        region: 'global',
        status: 'active',
        tags: {},
        metadata: {},
        deletedAt: null,
        scopeKey: 'pages',
      },
    ];

    const allDiscovered = scoped.scopes.flatMap((s) => s.resources);
    const recon = reconcileInventory(existingRows, allDiscovered, { completedScopes });

    // Only completed scope 'zones' marks old zone deleted; failed/denied scopes keep their records!
    expect(recon.toMarkDeletedIds).toEqual(['row_zone_old']);
    expect(recon.toMarkDeletedIds).not.toContain('row_dns_existing');
    expect(recon.toMarkDeletedIds).not.toContain('row_pages_existing');
  });

  it('enforces per-account concurrency ceiling across requests', async () => {
    let current = 0;
    let maxObserved = 0;

    const client = new CloudflareApiClient({
      apiToken: SECRET_TOKEN_A,
      maxConcurrent: 2,
      transport: async () => {
        current += 1;
        maxObserved = Math.max(maxObserved, current);
        await new Promise((r) => setTimeout(r, 15));
        current -= 1;
        return jsonResponse({ success: true, errors: [], result: { id: ACC_A, name: 'Concurrent Org' } });
      },
    });

    await Promise.all([
      client.getAccount(ACC_A),
      client.getAccount(ACC_A),
      client.getAccount(ACC_A),
      client.getAccount(ACC_A),
      client.getAccount(ACC_A),
    ]);
    expect(maxObserved).toBeLessThanOrEqual(2);
  });

  it('implements offset discoverResources pagination and explicit healthCheck statuses', async () => {
    const adapter = createFastAdapter(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/client/v4/user/tokens/verify') {
        return jsonResponse({ success: true, errors: [], result: { id: 'tok', status: 'active' } });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}`) {
        return jsonResponse({ success: true, errors: [], result: { id: ACC_A, name: 'Health Org' } });
      }
      if (u.pathname === '/client/v4/zones') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [{ id: 'z1', name: 'one.com', status: 'active', paused: false }],
          result_info: { page: 1, per_page: 50, total_pages: 1, total_count: 1 },
        });
      }
      if (u.pathname === '/client/v4/zones/z1/dns_records') {
        return jsonResponse({
          success: true,
          errors: [],
          result: [
            { id: 'd1', name: 'a.one.com', type: 'A', content: '192.0.2.1' },
            { id: 'd2', name: 'b.one.com', type: 'A', content: '192.0.2.2' },
          ],
          result_info: { page: 1, per_page: 100, total_pages: 1, total_count: 2 },
        });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/workers/scripts`) {
        return jsonResponse({ success: true, errors: [], result: [{ id: 'w1' }] });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/pages/projects`) {
        return jsonResponse({ success: true, errors: [], result: [], result_info: { total_pages: 1 } });
      }
      if (u.pathname === `/client/v4/accounts/${ACC_A}/r2/buckets`) {
        return jsonResponse({ success: true, errors: [], result: { buckets: [] }, result_info: {} });
      }
      return jsonResponse({ success: false, errors: [] }, 404);
    });

    const page1 = await adapter.discoverResources(
      { accountId: ACC_A, tokenType: 'user', apiToken: SECRET_TOKEN_A },
      { limit: 2 },
    );
    expect(page1.resources).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await adapter.discoverResources(
      { accountId: ACC_A, tokenType: 'user', apiToken: SECRET_TOKEN_A },
      { limit: 2, cursor: page1.nextCursor ?? undefined },
    );
    expect(page2.resources).toHaveLength(2);
    expect(page2.nextCursor).toBeNull();

    const healthOk = await adapter.healthCheck({
      accountId: ACC_A,
      tokenType: 'user',
      apiToken: SECRET_TOKEN_A,
    });
    expect(healthOk.healthy).toBe(true);
    expect(healthOk.status).toBe('connected');

    const deniedAdapter = createFastAdapter(async () =>
      jsonResponse({ success: false, errors: [{ code: 9109, message: 'Denied' }] }, 403),
    );
    const healthDenied = await deniedAdapter.healthCheck({
      accountId: ACC_A,
      tokenType: 'user',
      apiToken: SECRET_TOKEN_A,
    });
    expect(healthDenied.healthy).toBe(false);
    expect(healthDenied.status).toBe('permission_denied');
  });
});
