import { z } from 'zod';

export const currency = z.enum(['USD', 'INR']);
export type Currency = z.infer<typeof currency>;
export const day = z
  .string()
  .date()
  .refine((v) => !v.startsWith('0000-'));
export const isoDay = (date = new Date()) => date.toISOString().slice(0, 10);
export const shiftDay = (date: string, days: number) => isoDay(new Date(Date.parse(date) + days * 86400000));
export function monthStart(date: string, offset = 0) {
  const d = new Date(date.slice(0, 7) + '-01');
  d.setUTCMonth(d.getUTCMonth() + offset);
  return isoDay(d);
}

const SCALE = 1_000_000_000n;
export const decimal = z.string().regex(/^-?(0|[1-9]\d{0,19})(\.\d{1,9})?$/);
const positiveDecimal = decimal.refine((value) => !value.startsWith('-') && /[1-9]/.test(value));
// Integer billionths throughout. Bounds on external values are enforced by the schema.
export function units(value: string): bigint {
  if (!/^-?\d+(\.\d{1,9})?$/.test(value)) throw new Error('Invalid decimal');
  const [whole, fraction = ''] = value.replace('-', '').split('.');
  return (BigInt(whole!) * SCALE + BigInt(fraction.padEnd(9, '0'))) * (value.startsWith('-') ? -1n : 1n);
}
export function amount(value: bigint) {
  const abs = value < 0n ? -value : value;
  const frac = (abs % SCALE).toString().padStart(9, '0').replace(/0+$/, '');
  return (value < 0n ? '-' : '') + String(abs / SCALE) + (frac ? '.' + frac : '');
}
export function convert(value: bigint, rate: string) {
  const factor = units(rate);
  if (factor <= 0n) throw new Error('Invalid rate');
  const product = value * factor;
  return (product + ((product < 0n ? -1n : 1n) * SCALE) / 2n) / SCALE;
}
export const rateKey = (date: string, source: string, target: string) => [date, source, target].join('/');
export const chargeKinds = [
  'usage',
  'purchase',
  'tax',
  'credit',
  'refund',
  'discount',
  'adjustment',
] as const;
const dimension = z.string().trim().min(1).max(120);
export const costLine = z
  .object({
    sourceId: dimension,
    chargeStart: day,
    chargeEnd: day,
    periodStart: day,
    periodEnd: day,
    currency,
    billed: decimal,
    effective: decimal.nullable(),
    list: decimal.nullable(),
    category: z.enum(chargeKinds),
    estimated: z.boolean(),
    service: dimension,
    region: dimension.nullable(),
    project: dimension.nullable(),
    environment: dimension.nullable(),
    resource: dimension.nullable(),
    tags: z.record(dimension, dimension),
    quantity: decimal.nullable(),
    unit: dimension.nullable(),
    invoiceId: dimension.nullable(),
    commitmentId: dimension.nullable(),
  })
  .strict()
  .refine(
    (r) =>
      r.chargeStart < r.chargeEnd &&
      r.periodStart < r.periodEnd &&
      (r.quantity === null) === (r.unit === null),
    'Invalid interval or usage',
  );
export type CostLine = z.infer<typeof costLine>;
export const billingJob = z
  .object({ workspaceId: dimension, billingId: dimension, runId: dimension })
  .strict();
export type BillingJob = z.infer<typeof billingJob>;
export const billingAccountInput = z
  .object({
    provider: z.literal('mock'),
    payer: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{2,39}$/),
    currency,
    accountIds: z.array(dimension).max(100).default([]),
    refreshHours: z.number().int().min(12).max(24).default(24),
  })
  .strict();
export const scopeTypes = ['workspace', 'provider', 'account', 'service', 'project', 'environment'] as const;
export const budgetInput = z
  .object({
    name: z.string().trim().min(1).max(64),
    currency,
    limit: positiveDecimal,
    scope: z.enum(scopeTypes),
    target: dimension.nullable(),
    start: day.nullable(),
    end: day.nullable(),
    thresholds: z.array(z.number().int().min(1).max(1000)).min(1).max(12).default([50, 75, 90, 100]),
  })
  .strict()
  .refine(
    (v) =>
      (v.scope === 'workspace') === (v.target === null) &&
      ((v.start === null && v.end === null) || (v.start && v.end && v.start < v.end)) &&
      new Set(v.thresholds).size === v.thresholds.length,
  );
export type BudgetInput = z.infer<typeof budgetInput>;
export const groupKeys = [
  'day',
  'month',
  'service',
  'account',
  'provider',
  'region',
  'project',
  'resource',
  'environment',
  'category',
  'tag',
] as const;
export const explorerQuery = z
  .object({
    start: day,
    end: day,
    account: dimension.optional(),
    provider: z.literal('mock').optional(),
    service: dimension.optional(),
    region: dimension.optional(),
    project: dimension.optional(),
    environment: dimension.optional(),
    resource: dimension.optional(),
    category: z.enum(chargeKinds).optional(),
    group: z.enum(groupKeys).default('service'),
    tag: dimension.optional(),
    measure: z.enum(['billed', 'effective', 'list']).default('billed'),
    state: z.enum(['estimated', 'actual']).optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict()
  .refine(
    (q) =>
      q.start < q.end &&
      Date.parse(q.end) - Date.parse(q.start) <= 366 * 86400000 &&
      (q.group !== 'tag' || !!q.tag),
  );
export type ExplorerQuery = z.infer<typeof explorerQuery>;
export const historicalRate = z
  .object({
    date: day,
    source: currency,
    target: currency,
    rate: positiveDecimal,
    provenance: z.string().trim().min(2).max(80),
  })
  .strict()
  .refine((v) => v.source !== v.target && v.date <= isoDay());
export function reached(spend: string, limit: string, thresholds: number[]) {
  return thresholds.filter((t) => units(spend) * 100n >= units(limit) * BigInt(t));
}
