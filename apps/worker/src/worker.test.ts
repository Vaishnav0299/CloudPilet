import {
  cloudAccounts,
  cloudResources,
  eq,
  syncRuns,
  workspaces,
  type Database,
} from '@cloudpilot/db';
import { createTestDatabase } from '@cloudpilot/db/testing';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { CloudflareProviderAdapter } from '@cloudpilot/providers-cloudflare';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { InMemorySecretStore, buildSecretRef } from '@cloudpilot/secrets';
import { UnrecoverableError } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processSyncJob } from './processor.js';
import { enqueueDueScheduledSyncs } from './scheduler.js';

describe('CloudPilot sync worker processor', () => {
  let db: Database;
  let closeDb: () => Promise<void>;
  let secretStore: InMemorySecretStore;
  let registry: ProviderRegistry;
  let workspaceId: string;
  let accountId: string;
  let secretRef: string;

  beforeEach(async () => {
    const testDb = await createTestDatabase();
    db = testDb.db;
    closeDb = testDb.close;

    secretStore = new InMemorySecretStore();
    registry = new ProviderRegistry();
    registry.register(new MockCloudProvider());

    workspaceId = 'ws-worker-1';
    accountId = 'acc-worker-1';
    secretRef = buildSecretRef({ workspaceId, accountId });

    await db.insert(workspaces).values({
      id: workspaceId,
      name: 'Worker Test Workspace',
      slug: 'worker-test',
    });

    await db.insert(cloudAccounts).values({
      id: accountId,
      workspaceId,
      providerId: 'mock',
      displayName: 'Mock Prod',
      externalAccountId: 'mock-production-1234',
      status: 'syncing',
      secretRef,
      capabilities: {
        resources: true,
        billing: false,
        metrics: false,
        regions: true,
        pagination: true,
        readOnlyVerified: true,
        mutationsSupported: false,
        supportedResourceKinds: ['compute_instance', 'database'],
      },
      metadata: {},
    });
  });

  afterEach(async () => {
    await closeDb();
  });

  it('discovers paginated resources and reconciles upstream deletions', async () => {
    await secretStore.putSecret(secretRef, {
      apiToken: 'mock_token_123456',
      environment: 'production',
      scenario: 'rate_limited_once',
    });

    await db.insert(syncRuns).values({
      id: 'run-1',
      workspaceId,
      cloudAccountId: accountId,
      trigger: 'onboarding',
      status: 'queued',
      correlationId: 'corr-1',
    });

    const summary = await processSyncJob(
      {
        syncRunId: 'run-1',
        workspaceId,
        cloudAccountId: accountId,
        correlationId: 'corr-1',
        trigger: 'onboarding',
      },
      { db, secretStore, registry },
    );

    expect(summary).toEqual({
      discovered: 6,
      created: 6,
      updated: 0,
      unchanged: 0,
      markedDeleted: 0,
    });

    const [acct] = await db
      .select()
      .from(cloudAccounts)
      .where(eq(cloudAccounts.id, accountId));
    expect(acct?.status).toBe('connected');
    expect(acct?.lastSyncStatus).toBe('succeeded');

    // Switch scenario to empty to verify upstream deletion reconciliation
    await secretStore.putSecret(secretRef, {
      apiToken: 'mock_token_123456',
      environment: 'production',
      scenario: 'empty',
    });

    await db.insert(syncRuns).values({
      id: 'run-2',
      workspaceId,
      cloudAccountId: accountId,
      trigger: 'manual',
      status: 'queued',
      correlationId: 'corr-2',
    });

    const second = await processSyncJob(
      {
        syncRunId: 'run-2',
        workspaceId,
        cloudAccountId: accountId,
        correlationId: 'corr-2',
        trigger: 'manual',
      },
      { db, secretStore, registry },
    );

    expect(second.markedDeleted).toBe(6);
    const resources = await db
      .select()
      .from(cloudResources)
      .where(eq(cloudResources.cloudAccountId, accountId));
    expect(resources.every((r) => r.status === 'deleted_upstream' && r.deletedAt !== null)).toBe(
      true,
    );
  });

  it('rejects a job with another workspace and ignores a completed delivery', async () => {
    const payload = { syncRunId: 'run-duplicate', workspaceId, cloudAccountId: accountId,
      correlationId: 'corr-duplicate', trigger: 'manual' as const };
    await db.insert(syncRuns).values({
      id: payload.syncRunId, workspaceId, cloudAccountId: accountId, status: 'succeeded',
      correlationId: payload.correlationId, trigger: payload.trigger,
    });
    await expect(processSyncJob({ ...payload, workspaceId: 'other' }, { db, secretStore, registry }))
      .rejects.toBeInstanceOf(UnrecoverableError);
    await expect(processSyncJob(payload, { db, secretStore, registry })).resolves.toMatchObject({ created: 0 });
    const [run] = await db.select().from(syncRuns).where(eq(syncRuns.id, payload.syncRunId));
    expect(run?.status).toBe('succeeded');
  });

  it('recovers interrupted publication and releases terminal jobs without touching live jobs', async () => {
    const run = {
      id: 'pending-job', workspaceId, cloudAccountId: accountId, trigger: 'manual' as const,
      correlationId: 'correlation', createdAt: new Date(Date.now() - 120_000),
    };
    await db.insert(syncRuns).values(run);
    const queue = {
      jobState: async () => 'unknown',
      enqueueSync: async (payload: { syncRunId: string }) => payload.syncRunId,
    };
    expect(await enqueueDueScheduledSyncs({ db, intervalMinutes: 0, queue })).toBe(1);
    const [published] = await db.select().from(syncRuns);
    expect(published?.jobId).toBe(run.id);
    await db.update(syncRuns).set({ status: 'running', startedAt: run.createdAt });
    queue.jobState = async () => 'active';
    await enqueueDueScheduledSyncs({ db, intervalMinutes: 0, queue });
    expect((await db.select().from(syncRuns))[0]?.status).toBe('running');
    queue.jobState = async () => 'failed';
    await enqueueDueScheduledSyncs({ db, intervalMinutes: 0, queue });
    expect((await db.select().from(syncRuns))[0]?.errorCode).toBe('WORKER_INTERRUPTED');
    expect((await db.select().from(cloudAccounts))[0]?.status).toBe('error');
  });

  it('maps permission_denied and auth_failed errors to explicit account statuses', async () => {
    await secretStore.putSecret(secretRef, {
      apiToken: 'mock_token_123456',
      environment: 'sandbox',
      scenario: 'permission_denied',
    });

    await db.insert(syncRuns).values({
      id: 'run-perm',
      workspaceId,
      cloudAccountId: accountId,
      trigger: 'manual',
      status: 'queued',
      correlationId: 'corr-perm',
    });

    await expect(
      processSyncJob(
        {
          syncRunId: 'run-perm',
          workspaceId,
          cloudAccountId: accountId,
          correlationId: 'corr-perm',
          trigger: 'manual',
        },
        { db, secretStore, registry },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    const [permAcct] = await db
      .select()
      .from(cloudAccounts)
      .where(eq(cloudAccounts.id, accountId));
    expect(permAcct?.status).toBe('permission_denied');

    await secretStore.putSecret(secretRef, {
      apiToken: 'mock_token_123456',
      environment: 'sandbox',
      scenario: 'auth_failed_on_sync',
    });

    await db.insert(syncRuns).values({
      id: 'run-auth',
      workspaceId,
      cloudAccountId: accountId,
      trigger: 'manual',
      status: 'queued',
      correlationId: 'corr-auth',
    });

    await expect(
      processSyncJob(
        {
          syncRunId: 'run-auth',
          workspaceId,
          cloudAccountId: accountId,
          correlationId: 'corr-auth',
          trigger: 'manual',
        },
        { db, secretStore, registry },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    const [authAcct] = await db
      .select()
      .from(cloudAccounts)
      .where(eq(cloudAccounts.id, accountId));
    expect(authAcct?.status).toBe('disconnected');
  });

  it('reconciles Cloudflare partial failures per scope without deleting unavailable scopes, and prevents stale rotation/concurrent races', async () => {
    const cfAccountId = 'abcdef0123456789abcdef0123456789';
    const cfDbAccountId = 'acc-cf-worker-1';
    const cfSecretRef = buildSecretRef({ workspaceId, accountId: cfDbAccountId });

    const cfRegistry = new ProviderRegistry();
    cfRegistry.register(
      new CloudflareProviderAdapter({
        clientDefaults: {
          maxAttempts: 1,
          sleep: async () => {},
          transport: async (url) => {
            const p = new URL(url).pathname;
            if (p === '/client/v4/user/tokens/verify') {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: { id: 'tok', status: 'active' } }),
                { status: 200 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}`) {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: { id: cfAccountId, name: 'Partial CF Org' } }),
                { status: 200 },
              );
            }
            if (p === '/client/v4/zones') {
              return new Response(
                JSON.stringify({
                  success: true,
                  errors: [],
                  result: [{ id: 'z_live', name: 'live.dev', status: 'active', paused: false }],
                  result_info: { page: 1, per_page: 50, total_pages: 1, total_count: 1 },
                }),
                { status: 200 },
              );
            }
            if (p === '/client/v4/zones/z_live/dns_records') {
              // Permission denied for DNS scope! Must preserve existing DNS rows safely.
              return new Response(
                JSON.stringify({ success: false, errors: [{ code: 9109, message: 'DNS read forbidden' }] }),
                { status: 403 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}/workers/scripts`) {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: [{ id: 'edge-worker-1' }] }),
                { status: 200 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}/pages/projects`) {
              return new Response(
                JSON.stringify({ success: true, errors: [], result: [], result_info: { total_pages: 1 } }),
                { status: 200 },
              );
            }
            if (p === `/client/v4/accounts/${cfAccountId}/r2/buckets`) {
              return new Response(JSON.stringify({ success: false, errors: [] }), { status: 502 });
            }
            return new Response(JSON.stringify({ success: false, errors: [] }), { status: 404 });
          },
        },
      }),
    );

    secretStore.getRealProviderReadiness = async () => ({
      ready: true, mode: 'hardened', tlsEnabled: true, rootTokenProhibitedOk: true,
    });
    await secretStore.putSecret(cfSecretRef, {
      accountId: cfAccountId,
      tokenType: 'user',
      apiToken: 'cf_secret_token_partial_test_123456',
    });

    await db.insert(cloudAccounts).values({
      id: cfDbAccountId,
      workspaceId,
      providerId: 'cloudflare',
      displayName: 'Partial CF',
      externalAccountId: cfAccountId,
      status: 'syncing',
      secretRef: cfSecretRef,
      credentialVersion: 2,
      capabilities: {
        resources: true,
        billing: false,
        metrics: false,
        regions: true,
        pagination: true,
        readOnlyVerified: true,
        mutationsSupported: false,
        supportedResourceKinds: ['dns_zone', 'network', 'serverless_function', 'object_storage'],
      },
      metadata: {},
    });

    await db.insert(cloudResources).values([
      {
        id: 'old-zone',
        workspaceId,
        cloudAccountId: cfDbAccountId,
        providerId: 'cloudflare',
        externalId: `cf:${cfAccountId}:zone:z_removed`,
        kind: 'dns_zone',
        providerResourceType: 'cloudflare.zone',
        scopeKey: 'zones',
        name: 'removed.dev',
        region: 'global',
        status: 'active',
        tags: {},
        metadata: {},
      },
      {
        id: 'existing-dns',
        workspaceId,
        cloudAccountId: cfDbAccountId,
        providerId: 'cloudflare',
        externalId: `cf:${cfAccountId}:dns:z_live:rec1`,
        kind: 'network',
        providerResourceType: 'cloudflare.dns_record',
        parentExternalId: `cf:${cfAccountId}:zone:z_live`,
        scopeKey: 'dns_records',
        name: 'www.live.dev (A)',
        region: 'global',
        status: 'active',
        tags: {},
        metadata: {},
      },
    ]);

    await db.insert(syncRuns).values({
      id: 'cf-run-partial',
      workspaceId,
      cloudAccountId: cfDbAccountId,
      trigger: 'manual',
      status: 'queued',
      credentialVersion: 2,
      correlationId: 'corr-cf-partial',
    });

    const partialSummary = await processSyncJob(
      {
        syncRunId: 'cf-run-partial',
        workspaceId,
        cloudAccountId: cfDbAccountId,
        correlationId: 'corr-cf-partial',
        trigger: 'manual',
        credentialVersion: 2,
      },
      { db, secretStore, registry: cfRegistry },
    );

    expect(partialSummary.created).toBe(2); // z_live + edge-worker-1
    expect(partialSummary.markedDeleted).toBe(1); // ONLY old-zone deleted; existing-dns preserved!

    const cfRes = await db
      .select()
      .from(cloudResources)
      .where(eq(cloudResources.cloudAccountId, cfDbAccountId));
    expect(cfRes.find((r) => r.id === 'existing-dns')?.deletedAt).toBeNull();
    expect(cfRes.find((r) => r.id === 'old-zone')?.deletedAt).not.toBeNull();

    const [cfAcc] = await db.select().from(cloudAccounts).where(eq(cloudAccounts.id, cfDbAccountId));
    expect(cfAcc?.status).toBe('connected');
    expect(cfAcc?.lastErrorCode).toBe('PARTIAL_SYNC');

    // Outdated credentialVersion job is rejected without touching newer state
    await db.insert(syncRuns).values({
      id: 'cf-run-stale',
      workspaceId,
      cloudAccountId: cfDbAccountId,
      trigger: 'manual',
      status: 'queued',
      credentialVersion: 1,
      correlationId: 'corr-stale',
    });
    await expect(
      processSyncJob(
        {
          syncRunId: 'cf-run-stale',
          workspaceId,
          cloudAccountId: cfDbAccountId,
          correlationId: 'corr-stale',
          trigger: 'manual',
          credentialVersion: 1,
        },
        { db, secretStore, registry: cfRegistry },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    // Concurrent active run blocks colliding job
    await db.insert(syncRuns).values([
      {
        id: 'cf-run-active',
        workspaceId,
        cloudAccountId: cfDbAccountId,
        trigger: 'manual',
        status: 'running',
        startedAt: new Date(),
        credentialVersion: 2,
        correlationId: 'corr-active',
      },
      {
        id: 'cf-run-colliding',
        workspaceId,
        cloudAccountId: cfDbAccountId,
        trigger: 'manual',
        status: 'queued',
        credentialVersion: 2,
        correlationId: 'corr-collide',
      },
    ]);
    await expect(
      processSyncJob(
        {
          syncRunId: 'cf-run-colliding',
          workspaceId,
          cloudAccountId: cfDbAccountId,
          correlationId: 'corr-collide',
          trigger: 'manual',
          credentialVersion: 2,
        },
        { db, secretStore, registry: cfRegistry },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    // Mark active run finished and backdate account lastSyncedAt so periodic scheduler enqueues it
    await db.update(syncRuns).set({ status: 'succeeded' }).where(eq(syncRuns.id, 'cf-run-active'));
    await db
      .update(cloudAccounts)
      .set({ lastSyncedAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(cloudAccounts.id, cfDbAccountId));

    const queuedPayloads: unknown[] = [];
    const scheduledCount = await enqueueDueScheduledSyncs({
      db,
      intervalMinutes: 15,
      queue: {
        enqueueSync: async (p) => {
          queuedPayloads.push(p);
          return p.syncRunId;
        },
      },
    });
    expect(scheduledCount).toBeGreaterThanOrEqual(1);
    expect(queuedPayloads.some((p) => (p as { cloudAccountId: string }).cloudAccountId === cfDbAccountId)).toBe(true);
  });
});
