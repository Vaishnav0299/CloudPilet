import { describe, it, expect } from 'vitest';
import {
  securityRules,
  coversSecurityScope,
  evaluateControl,
  fingerprint,
  securityReport,
  remediation,
  type AssessmentResult,
} from '@cloudpilot/provider-core';
import { defaultSecurityPolicy as policy, posture, assessmentJob, securityPolicy } from '@cloudpilot/shared';
import { MockCloudProvider } from './index.js';

const rule = securityRules.find((x) => x.id === 'BACKUP')!;
const asset: AssessmentResult = {
  id: 'vm',
  kind: 'compute_instance',
  discovery: 'complete',
  fields: { backedUp: false },
};
const check = evaluateControl(rule, asset, policy);
describe('security evidence and rule contracts', () => {
  it('distinguishes all five states and validates configuration without coercion', () => {
    expect(check.state).toBe('failed');
    expect(evaluateControl(rule, { ...asset, fields: { backedUp: true } }, policy).state).toBe('passed');
    expect(evaluateControl(rule, { ...asset, fields: {} }, policy).state).toBe('unknown');
    expect(evaluateControl(rule, { ...asset, kind: 'network' }, policy).state).toBe('not_applicable');
    expect(evaluateControl(rule, asset, { ...policy, requireBackups: false }).state).toBe('not_applicable');
    expect(evaluateControl(rule, { ...asset, discovery: 'denied' }, policy).state).toBe('not_evaluated');
    expect(() =>
      evaluateControl(rule, { ...asset, fields: { backedUp: 'true' as unknown as boolean } }, policy),
    ).toThrow();
  });
  it('evaluates every rule against a passing, failing and missing input', () => {
    for (const r of securityRules) {
      const target = { ...asset, kind: r.kinds[0]! };
      const state = (value: boolean | number) =>
        evaluateControl(r, { ...target, fields: { [r.field]: value } }, policy).state;
      expect(state(r.compare === 'true' ? true : r.compare === 'minimum' ? 31 : 90)).toBe('passed');
      expect(state(r.compare === 'true' ? false : r.compare === 'minimum' ? 30 : 91)).toBe('failed');
      expect(evaluateControl(r, { ...target, fields: {} }, policy).state).toBe('unknown');
    }
  });
  it('rejects negative elapsed ages, allows expired credentials and hides denied evidence', () => {
    const identity = { ...asset, kind: 'identity' as const };
    const age = securityRules.find((x) => x.id === 'AGE')!;
    const expiry = securityRules.find((x) => x.id === 'EXPIRY')!;
    expect(() => evaluateControl(age, { ...identity, fields: { ageDays: -1 } }, policy)).toThrow();
    expect(evaluateControl(expiry, { ...identity, fields: { expiresDays: -1 } }, policy).state).toBe(
      'failed',
    );
    for (const discovery of ['partial', 'denied', 'unsupported'] as const) {
      expect(evaluateControl(rule, { ...asset, discovery }, policy)).toMatchObject({
        state: 'not_evaluated',
        evidence: { value: null },
      });
    }
  });
  it('compares the current resource and rule versions against every stored control', () => {
    const vm = { id: 'vm', kind: 'compute_instance' as const, externalId: 'fixture' };
    const rows = securityRules
      .filter((r) => r.kinds.includes(vm.kind))
      .map((r) => ({
        resourceId: vm.id,
        kind: vm.kind,
        check: { ruleId: r.id, version: r.version },
      }));
    expect(coversSecurityScope([vm], rows)).toBe(true);
    expect(coversSecurityScope(undefined, rows)).toBe(false);
    expect(coversSecurityScope([{ ...vm, id: 'other' }], rows)).toBe(false);
    expect(coversSecurityScope([{ ...vm, kind: 'database' }], rows)).toBe(false);
    expect(coversSecurityScope([vm], [rows[1]!, ...rows.slice(1)])).toBe(false);
    expect(
      coversSecurityScope(
        [vm],
        rows.map((r) => ({ ...r, check: { ...r.check, version: 2 } })),
      ),
    ).toBe(false);
  });
  it('uses versioned stable fingerprints scoped to account, workspace and resource', () => {
    const hash = fingerprint('w', 'a', 'r', check);
    expect(fingerprint('w', 'a', 'r', { ...check })).toBe(hash);
    for (const variant of [
      fingerprint('b', 'a', 'r', check),
      fingerprint('w', 'b', 'r', check),
      fingerprint('w', 'a', 's', check),
      fingerprint('w', 'a', 'r', { ...check, version: 2 }),
    ])
      expect(variant).not.toBe(hash);
  });
  it('reports coverage independently and never gives a score to an incomplete run', () => {
    const pass = { state: 'passed', severity: 'critical' } as const;
    const unknown = { state: 'unknown', severity: 'low' } as const;
    expect(posture([pass, check], true)).toMatchObject({ score: 58, coverage: 100 });
    expect(posture([pass, unknown], true)).toMatchObject({ score: null, coverage: 50 });
    expect(posture([pass, pass, pass, pass, unknown], true)).toMatchObject({ score: 100, coverage: 80 });
    expect(posture([pass], false).score).toBeNull();
    expect(posture([], true).score).toBeNull();
  });
  it('rejects credentials, untrusted provider fields and arbitrary policy expressions', () => {
    expect(
      assessmentJob.safeParse({ workspaceId: 'w', accountId: 'a', runId: crypto.randomUUID(), token: 'bad' })
        .success,
    ).toBe(false);
    expect(securityPolicy.safeParse({ ...policy, script: 'example' }).success).toBe(false);
    expect(
      securityReport.safeParse({
        simulated: true,
        assets: [{ ...asset, fields: { privateKey: 'never save' } }],
        identities: [],
      }).success,
    ).toBe(false);
  });
  it('labels simulation and gates snapshot guidance on operation support', async () => {
    const adapter = new MockCloudProvider().security;
    const input = {
      workspaceId: 'w',
      accountId: 'a',
      assets: [{ id: 'vm', kind: 'compute_instance', externalId: 'fixture' }],
      scenario: 'mixed',
    } as const;
    const get = () => adapter.assess({ ...input, assets: [...input.assets] }, new AbortController().signal);
    expect(await get()).toEqual(await get());
    expect((await get()).simulated).toBe(true);
    const f = { id: 'test', resourceId: 'vm', check };
    expect(remediation(f, false).action).toBeNull();
    expect(remediation(f, true)).toMatchObject({
      action: 'snapshot',
      advisoryOnly: true,
      permission: 'operation:request',
    });
    expect(remediation(f, true).approval).toMatch(/approvals/);
  });
});
