import { describe, expect, it } from 'vitest';
import { ProviderError, withRateLimitRetry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from './index.js';

describe('MockCloudProvider', () => {
  const provider = new MockCloudProvider();

  it('validates credentials and detects read-only capabilities', async () => {
    const result = await provider.validateCredentials({
      apiToken: 'mock_token_123456',
      environment: 'staging',
      scenario: 'healthy',
    });

    expect(result.externalAccountId).toMatch(/^mock-staging-/);
    expect(result.capabilities.readOnlyVerified).toBe(true);
    expect(result.capabilities.mutationsSupported).toBe(false);
    expect(result.metadata).toEqual({
      environment: 'staging',
      scenario: 'healthy',
      readOnlyScope: 'inventory:read',
    });
  });

  it('derives distinct external account IDs for multiple accounts sharing a token prefix', async () => {
    const first = await provider.validateCredentials({
      apiToken: 'mock_token_alpha_1',
      environment: 'sandbox',
    });
    const second = await provider.validateCredentials({
      apiToken: 'mock_token_beta_2',
      environment: 'sandbox',
    });
    expect(first.externalAccountId).not.toBe(second.externalAccountId);
  });

  it('paginates discovered resources deterministically across multiple pages', async () => {
    const creds = {
      apiToken: 'mock_token_123456',
      environment: 'production',
      scenario: 'healthy',
    };

    const page1 = await provider.discoverResources(creds, { limit: 2 });
    expect(page1.resources).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await provider.discoverResources(creds, {
      limit: 2,
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.resources).toHaveLength(2);
    expect(page2.nextCursor).not.toBeNull();

    const page3 = await provider.discoverResources(creds, {
      limit: 2,
      cursor: page2.nextCursor ?? undefined,
    });
    expect(page3.resources).toHaveLength(2);
    expect(page3.nextCursor).toBeNull();
  });

  it('recovers from simulated rate limit via retry policy and surfaces permission errors', async () => {
    const rateLimitedCreds = {
      apiToken: 'mock_token_123456',
      environment: 'sandbox',
      scenario: 'rate_limited_once',
    };

    const page = await withRateLimitRetry(
      (attempt) => provider.discoverResources(rateLimitedCreds, { limit: 10, attempt }),
      { sleep: async () => {} },
    );
    expect(page.resources.length).toBe(6);

    await expect(
      provider.discoverResources(
        {
          apiToken: 'mock_token_123456',
          environment: 'sandbox',
          scenario: 'permission_denied',
        },
        {},
      ),
    ).rejects.toMatchObject({
      name: 'ProviderError',
      code: 'PERMISSION_DENIED',
    } satisfies Partial<ProviderError>);
  });
});
