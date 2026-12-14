import { describe, expect, it } from 'vitest';
import {
  amount,
  billingJob,
  budgetInput,
  convert,
  decimal,
  explorerQuery,
  hasPermission,
  historicalRate,
  monthStart,
  reached,
  shiftDay,
  units,
} from './index.js';

describe('exact cost arithmetic', () => {
  it('preserves nine places, large values and negative corrections', () => {
    expect(amount(units('0.1') + units('0.2') - units('0.299999999'))).toBe('0.000000001');
    expect(amount(units('-9007199254740993.000000001'))).toBe('-9007199254740993.000000001');
    expect(amount(convert(units('-0.000000001'), '0.5'))).toBe('-0.000000001');
    expect(amount(convert(units('23.98'), '83.6423'))).toBe('2005.742354');
  });
  it('rejects scientific notation, overflow, floats and invalid rates', () => {
    for (const v of ['1.1234567891', '1e4', 'NaN', '-', '0x20', 1.1, '1'.repeat(21)])
      expect(decimal.safeParse(v).success).toBe(false);
    expect(() => convert(1n, '0')).toThrow();
    expect(
      historicalRate.safeParse({
        date: '2025-01-01',
        rate: '1',
        source: 'USD',
        target: 'USD',
        provenance: 'manual',
      }).success,
    ).toBe(false);
  });
  it('checks thresholds without rounding a near miss up', () => {
    expect(reached('49.999999999', '100', [50, 75])).toEqual([]);
    expect(reached('75', '100', [50, 75, 90])).toEqual([50, 75]);
    expect(
      budgetInput.safeParse({
        name: 'Budget',
        currency: 'USD',
        scope: 'workspace',
        target: null,
        start: null,
        end: null,
        limit: '100',
        thresholds: [50, 50],
      }).success,
    ).toBe(false);
  });
  it('bounds UTC ranges including leap dates and year changes', () => {
    expect(shiftDay('2024-02-28', 1)).toBe('2024-02-29');
    expect(monthStart('2025-01-31', -1)).toBe('2024-12-01');
    expect(explorerQuery.safeParse({ start: '2024-01-01', end: '2025-03-01' }).success).toBe(false);
  });
  it('restricts finance roles and rejects secrets on the queue', () => {
    expect(hasPermission('viewer', 'cost:read')).toBe(false);
    expect(hasPermission('operator', 'cost:read')).toBe(true);
    expect(hasPermission('operator', 'budget:manage')).toBe(false);
    expect(hasPermission('admin', 'finance:export')).toBe(false);
    expect(
      billingJob.safeParse({ workspaceId: 'w', billingId: 'a', runId: 'r', token: 'sensitive' }).success,
    ).toBe(false);
  });
});
