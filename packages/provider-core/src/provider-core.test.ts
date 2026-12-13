import { describe, expect, it } from 'vitest';
import {
  ProviderError,
  ProviderRegistry,
  reconcileInventory,
  withRateLimitRetry,
  type CloudProviderAdapter,
} from './index.js';
import { z } from 'zod';

const stubAdapter: CloudProviderAdapter = {
  providerId: 'mock',
  displayName: 'Mock Cloud',
  description: 'Deterministic mock adapter',
  integrationOrder: 1,
  credentialSchema: z.object({ apiToken: z.string() }),
  async detectCapabilities() {
    return {
      resources: true,
      billing: false,
      metrics: false,
      regions: true,
      pagination: true,
      readOnlyVerified: true,
      mutationsSupported: false,
      supportedResourceKinds: ['compute_instance', 'database'],
    };
  },
  async validateCredentials() {
    return {
      externalAccountId: 'mock-acct-1',
      capabilities: await this.detectCapabilities(),
      metadata: { mode: 'test' },
    };
  },
  async discoverResources() {
    return { resources: [], nextCursor: null };
  },
  async healthCheck() {
    return { healthy: true, status: 'connected', checkedAt: new Date().toISOString() };
  },
};

describe('provider-core', () => {
  it('registers adapters and returns ordered provider descriptors', async () => {
    const registry = new ProviderRegistry();
    registry.register(stubAdapter);
    const list = await registry.listDescriptors();
    expect(list[0]?.providerId).toBe('mock');
    expect(list[0]?.enabled).toBe(true);
    expect(list.filter((p) => !p.enabled).map((p) => p.providerId)).toEqual([
      'cloudflare', 'supabase', 'aws', 'digitalocean', 'vercel', 'azure', 'gcp', 'oracle', 'hetzner',
    ]);
    expect(() => registry.get('supabase')).toThrow('not currently enabled');
  });

  it('retries retryable provider rate-limit errors and fails fast on auth errors', async () => {
    let attempts = 0;
    const result = await withRateLimitRetry(
      async (attempt) => {
        attempts = attempt;
        if (attempt === 1) {
          throw new ProviderError({
            code: 'RATE_LIMITED',
            providerId: 'mock',
            message: 'Too many requests',
            retryAfterMs: 10,
          });
        }
        return 'ok';
      },
      { maxAttempts: 3, sleep: async () => {} },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(2);

    await expect(
      withRateLimitRetry(
        async () => {
          throw new ProviderError({
            code: 'AUTH_FAILED',
            providerId: 'mock',
            message: 'Invalid token',
          });
        },
        { maxAttempts: 3, sleep: async () => {} },
      ),
    ).rejects.toThrow('Invalid token');
  });

  it('reconciles created, updated, unchanged, and deleted upstream resources', () => {
    const result = reconcileInventory(
      [
        {
          id: 'r1',
          externalId: 'ext-1',
          kind: 'compute_instance',
          name: 'api-node-1',
          region: 'us-east-1',
          status: 'active',
          tags: { env: 'prod' },
          metadata: { vcpus: 4 },
          deletedAt: null,
        },
        {
          id: 'r2',
          externalId: 'ext-2',
          kind: 'database',
          name: 'pg-main',
          region: 'us-east-1',
          status: 'active',
          tags: {},
          metadata: { engine: 'postgres' },
          deletedAt: null,
        },
        {
          id: 'r3',
          externalId: 'ext-3',
          kind: 'object_storage',
          name: 'old-bucket',
          region: 'eu-west-1',
          status: 'active',
          tags: {},
          metadata: {},
          deletedAt: null,
        },
      ],
      [
        {
          externalId: 'ext-1',
          kind: 'compute_instance',
          name: 'api-node-1',
          region: 'us-east-1',
          status: 'active',
          tags: { env: 'prod' },
          metadata: { vcpus: 4, apiSecret: 'must-strip' },
        },
        {
          externalId: 'ext-2',
          kind: 'database',
          name: 'pg-main',
          region: 'us-east-1',
          status: 'degraded',
          tags: {},
          metadata: { engine: 'postgres' },
        },
        {
          externalId: 'ext-4',
          kind: 'network',
          name: 'vpc-core',
          region: 'us-east-1',
          status: 'active',
          tags: {},
          metadata: { cidr: '10.0.0.0/16' },
        },
      ],
    );

    expect(result.summary).toEqual({
      discovered: 3,
      created: 1,
      updated: 2,
      unchanged: 0,
      markedDeleted: 1,
    });
    expect(result.toCreate[0]?.externalId).toBe('ext-4');
    expect(result.toMarkDeletedIds).toEqual(['r3']);
    expect(result.toUpdate.find((u) => u.id === 'r1')?.resource.metadata).toEqual({
      vcpus: 4,
      apiSecret: '[REDACTED]',
    });
  });
});
