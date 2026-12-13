import { describe, expect, it } from 'vitest';
import { digest, eligible, previewAction, ProviderRegistry, type EvaluationContext } from '@cloudpilot/provider-core';
import { operationJob, policySchema, type ActionInput, type ActionName } from '@cloudpilot/shared';
import { MockCloudProvider } from './index.js';

const adapter = new MockCloudProvider();
const management = adapter.management;
function context(): EvaluationContext {
  return { workspaceId: 'w', accountId: 'a', externalAccountId: 'mock-1', requester: 'owner', owner: true,
    inventoryVersion: 1, version: 2, revisions: [], dependencies: [], members: 1, sourceProduction: false,
    protection: { environment: 'development', locked: false, requireApproval: false, deleteProtected: true },
    policy: policySchema.parse({}), resource: { id: 'vm', providerId: 'mock', kind: 'compute_instance',
      status: 'active', externalId: 'vm-1', region: 'test', name: 'app', tags: {}, metadata: {} } };
}
const input: ActionInput = { resourceId: 'vm', action: 'stop', params: { simulation: 'normal' } };

describe('management contracts', () => {
  it('registers an explicit action set and rejects duplicate actions and secret-bearing payloads', () => {
    const duplicate = new MockCloudProvider();
    Object.defineProperty(duplicate, 'management', { value: { ...management, definitions: [...management.definitions, management.definitions[0]!] } });
    expect(() => new ProviderRegistry().register(duplicate)).toThrow('Duplicate');
    expect(eligible(undefined, context())).toEqual([]);
    expect(operationJob.safeParse({ workspaceId: 'w', operationId: crypto.randomUUID(), token: 'unsafe' }).success).toBe(false);
  });
  it('previews without changing state and binds approvals to exact parameters, scope and credential', () => {
    const ctx = context();
    const plan = previewAction(management, ctx, input);
    expect(ctx.resource.status).toBe('active');
    expect(plan).toMatchObject({ freshLogin: true, requiresApproval: true, independent: false, after: { status: 'stopped' } });
    for (const changes of [{ version: 3 }, { inventoryVersion: 3 }, { accountId: 'other' }, { revisions: ['changed'] },
      { members: 2 }, { requester: 'new' }]) {
      expect(previewAction(management, { ...ctx, ...changes }, input).fingerprint).not.toBe(plan.fingerprint);
    }
    expect(previewAction(management, ctx, { ...input, params: { simulation: 'timeout' } }).fingerprint).not.toBe(plan.fingerprint);
    expect(previewAction(management, { ...ctx, members: 2 }, input).independent).toBe(true);
    expect(digest({ a: 1, b: 2 })).toBe(digest({ b: 2, a: 1 }));
  });
  it('enforces parameter allowlists, provider, account, resource, dependency, window and production protections', () => {
    const ctx = context();
    for (const p of [{ enabled: false }, { blockedAccounts: ['a'] }, { blockedProviders: ['mock'] },
      { blockedActions: ['stop'] }, { windowStart: 9, windowEnd: 17 }]) {
      expect(() => previewAction(management, { ...ctx, policy: policySchema.parse(p) }, input,
        new Date('2026-01-01T04:00:00Z'))).toThrow();
    }
    for (const patch of [{ sourceProduction: true }, { protection: { ...ctx.protection, locked: true } },
      { dependencies: [{ id: 'd', status: 'error' }] }]) expect(eligible(management, { ...ctx, ...patch })).toHaveLength(0);
    expect(() => previewAction(management, ctx, { ...input, params: { simulation: 'normal', size: 'large' } })).toThrow();
    expect(() => previewAction(management, ctx, { ...input, action: 'start' })).toThrow();
    expect(() => previewAction(management, ctx, { ...input, action: 'resize' })).toThrow();
    ctx.resource.providerId = 'cloudflare';
    expect(eligible(management, ctx)).toHaveLength(0);
  });
  it('verifies identity, scope, expiry and version independently of inventory credentials', () => {
    const identity = { workspaceId: 'w', accountId: 'a', version: 1, externalAccountId: 'mock-1', expiresAt: new Date(Date.now()+60000).toISOString() };
    const cred = management.issue(identity);
    expect(management.authorize(identity, cred)).toBe(true);
    for (const patch of [{ version: 2 }, { workspaceId: 'other' }, { scope: 'inventory:read' }, { externalAccountId: 'other' }]) {
      expect(management.authorize(identity, { ...cred, ...patch })).toBe(false);
    }
    const expired = { ...identity, expiresAt: new Date(0).toISOString() };
    expect(management.authorize(expired, management.issue(expired))).toBe(false);
  });
  it.each<ActionName>(['start','stop','restart','resize','snapshot','dns_update','create','delete'])('simulates %s in isolation', async action => {
    const ctx = context();
    if (action === 'start') ctx.resource.status = 'stopped';
    if (action === 'dns_update') ctx.resource.kind = 'dns_zone';
    const request: ActionInput = { ...input, action, params: { simulation: 'normal',
      ...(action === 'resize' ? { size: 'large' as const } : {}),
      ...(action === 'dns_update' ? { address: '192.0.2.1' } : {}) } };
    const restricted = action === 'create' || action === 'delete';
    if (restricted) expect(() => previewAction(management, ctx, request)).toThrow();
    const preview = restricted ? previewAction(management, ctx, input) : previewAction(management, ctx, request);
    const execution = { ...request, operationId: 'test', preview, resource: ctx.resource, attempt: 1, signal: new AbortController().signal };
    const result = await management.execute(execution, {});
    if (restricted) expect(result).toMatchObject(action === 'create' ? { created: true } : { status: 'deleted_upstream' });
    else {
      expect(await management.verify(execution, result)).toBe(true);
      expect(await management.verify(execution, { ...result, operationId: 'different' })).toBe(false);
    }
  });
});
