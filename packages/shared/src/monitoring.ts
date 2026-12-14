import { z } from 'zod';

export const metricKeys = ['cpu', 'memory', 'disk', 'network', 'availability'] as const;
export type MetricKey = (typeof metricKeys)[number];
export const metrics: Record<MetricKey, { name: string; unit: string }> = {
  cpu: { name: 'CPU utilization', unit: '%' },
  memory: { name: 'Memory used', unit: '%' },
  disk: { name: 'Disk utilization', unit: '%' },
  network: { name: 'Network traffic', unit: 'B/s' },
  availability: { name: 'Availability', unit: '%' },
};
const percent = z.number().finite().min(0).max(100).nullable();
export const observation = z
  .object({
    at: z.number().int().positive().safe(),
    health: z.enum(['healthy', 'degraded', 'unavailable', 'unknown']),
    values: z
      .object({
        cpu: percent,
        memory: percent,
        disk: percent,
        network: z.number().finite().min(0).nullable(),
        availability: percent,
      })
      .strict(),
  })
  .strict();
export type Observation = z.infer<typeof observation>;
export const scenarios = ['normal', 'high', 'missing', 'delayed', 'failure', 'denied'] as const;
export type Scenario = (typeof scenarios)[number];
const interval = z.number().int().min(60).max(3600).default(300);
export const targetInput = z
  .object({ resourceId: z.string().min(1).max(128), interval, scenario: z.enum(scenarios).default('normal') })
  .strict();
export const targetEdit = z
  .object({ enabled: z.boolean(), interval, scenario: z.enum(scenarios).optional() })
  .strict();
export const uptimeInput = z
  .object({
    origin: z.string().max(260),
    interval,
    timeout: z.number().int().min(1000).max(10000),
    expected: z
      .number()
      .int()
      .min(200)
      .max(599)
      .refine((s) => s < 300 || s >= 400),
  })
  .strict();
export const monitorJob = z
  .object({ workspaceId: z.string().min(1).max(128), targetId: z.string().uuid(), runId: z.string().uuid() })
  .strict();
export type MonitorJob = z.infer<typeof monitorJob>;
export const ruleKinds = [
  'cpu',
  'memory',
  'disk',
  'endpoint',
  'missing',
  'worker_failure',
  'queue_backlog',
] as const;
export type RuleKind = (typeof ruleKinds)[number];
export const ruleInput = z
  .object({
    targetId: z.string().uuid(),
    kind: z.enum(ruleKinds),
    threshold: z.number().int().min(1).max(100).default(1),
    consecutive: z.number().int().min(1).max(10).default(2),
  })
  .strict();
export const seriesQuery = z
  .object({
    hours: z.coerce.number().int().min(1).max(168).default(24),
    limit: z.coerce.number().int().min(1).max(240).default(120),
  })
  .strict();
export const maintenanceInput = z.object({ minutes: z.number().int().min(0).max(1440) }).strict();
export type AlertState = 'pending' | 'firing' | 'resolved';
export function advanceAlert(
  previous: { state: AlertState; breaches: number },
  active: boolean | null,
  consecutive: number,
) {
  if (active === null) return { ...previous, event: null };
  const breaches = active ? Math.min(previous.breaches + 1, consecutive) : 0;
  const state: AlertState = !active ? 'resolved' : breaches >= consecutive ? 'firing' : 'pending';
  const event =
    state === 'firing' && previous.state !== 'firing'
      ? 'firing'
      : state === 'resolved' && previous.state === 'firing'
        ? 'recovery'
        : null;
  return { state, breaches, event };
}
export function staleSample(at: number | null, interval: number, now = Date.now()) {
  return at !== null && now - at > interval * 2000;
}
export const fixtureOrigin = 'https://uptime.cloudpilot.test';
export function approvedOrigins(workspaceId: string, config: string | undefined, fixture = false): string[] {
  if (fixture) return [fixtureOrigin];
  try {
    const parsed: unknown = JSON.parse(config ?? '{}');
    const list = z.record(z.array(z.string()).max(20)).parse(parsed)[workspaceId] ?? [];
    return [
      ...new Set(
        list.filter((origin) => {
          if (!/^https?:\/\/[a-z0-9.-]{1,253}$/.test(origin)) return false;
          const url = new URL(origin);
          const labels = url.hostname.split('.');
          return (
            origin === url.origin &&
            labels.length > 1 &&
            /^[a-z]{2,63}$/.test(labels.at(-1)!) &&
            !/(?:^|\.)(?:localhost|internal|local|invalid|test|home|arpa|lan)$/.test(url.hostname) &&
            labels.every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
          );
        }),
      ),
    ];
  } catch {
    return [];
  }
}
