import { describe, it, expect } from 'vitest';
import { normalizeObservation } from '@cloudpilot/provider-core';
import { advanceAlert, metricKeys, monitorJob, staleSample } from '@cloudpilot/shared';
import { MockCloudProvider } from './index.js';
const target = {
  workspaceId: 'w',
  accountId: 'a',
  resourceId: 'r',
  externalAccount: 'a1',
  externalResource: 'r1',
};
const at = 20000000000;
const query = { target, at, signal: new AbortController().signal };
const api = new MockCloudProvider().monitoring;
describe('simulated monitoring contract', () => {
  it('declares simulation and stable normalized units for all five measurements', async () => {
    expect(api.capabilities.simulated).toBe(true);
    expect(api.capabilities.definitions.map((x) => x.key)).toEqual(metricKeys);
    const result = await api.collect({ ...query, scenario: 'normal' });
    expect(await api.collect({ ...query, scenario: 'normal' })).toEqual(result);
    expect(normalizeObservation(result, target, null, at).health).toBe('healthy');
  });
  it('rejects wrong identities, malformed numbers, duplicate, future and out-of-order samples', async () => {
    const result = await api.collect({ ...query, scenario: 'high' });
    for (const key of Object.keys(target))
      expect(() => normalizeObservation(result, { ...target, [key]: 'other' }, null, at)).toThrow();
    for (const previous of [at, at + 1])
      expect(() => normalizeObservation(result, target, previous, at)).toThrow();
    expect(() => normalizeObservation(result, target, null, at - 1)).toThrow();
    for (const n of [101, NaN, Infinity, -1]) {
      result.sample.values.cpu = n;
      expect(() => normalizeObservation(result, target, null, at)).toThrow();
    }
  });
  it('preserves unknown values and detects delayed data', async () => {
    const { sample } = await api.collect({ ...query, scenario: 'missing' });
    expect(Object.values(sample.values).every((x) => x === null)).toBe(true);
    expect(sample.health).toBe('unknown');
    expect(staleSample((await api.collect({ ...query, scenario: 'delayed' })).sample.at, 3600, at)).toBe(
      true,
    );
    expect(staleSample(at, 60, at + 120000)).toBe(false);
  });
  it('does not resolve a firing alert from unknown data or notify twice', () => {
    const pending = advanceAlert({ state: 'resolved', breaches: 0 }, true, 2);
    expect(pending.state).toBe('pending');
    const fired = advanceAlert(pending, true, 2);
    expect(fired.event).toBe('firing');
    expect(advanceAlert(fired, true, 2).event).toBeNull();
    expect(advanceAlert(fired, null, 2)).toMatchObject({ state: 'firing', event: null });
    expect(advanceAlert(fired, false, 2).event).toBe('recovery');
  });
  it('rejects job payloads with credentials', () => {
    const job = { workspaceId: 'w', targetId: crypto.randomUUID(), runId: crypto.randomUUID() };
    expect(monitorJob.parse(job)).toEqual(job);
    expect(monitorJob.safeParse({ ...job, credentials: 'private' }).success).toBe(false);
  });
});
