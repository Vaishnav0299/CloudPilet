import { observation, type MetricKey, type Observation, type Scenario } from '@cloudpilot/shared';

export interface MonitoringTarget {
  workspaceId: string;
  accountId: string;
  externalAccount: string;
  resourceId: string;
  externalResource: string;
}
export interface MetricQuery {
  target: MonitoringTarget;
  at: number;
  scenario: Scenario;
  signal: AbortSignal;
}
export interface MetricDefinition {
  key: MetricKey;
  name: string;
  unit: string;
}
export interface MetricSeries {
  metric: MetricDefinition;
  points: Array<{ at: number; value: number | null }>;
}
export type ResourceHealth = Observation['health'];
export interface CollectionResult {
  target: MonitoringTarget;
  sample: Observation;
}
export interface MonitoringAdapter {
  capabilities: { definitions: MetricDefinition[]; resourceHealth: boolean; simulated: boolean };
  collect(query: MetricQuery): Promise<CollectionResult>;
}
export function normalizeObservation(
  result: CollectionResult,
  target: MonitoringTarget,
  previous: number | null,
  now: number,
) {
  for (const key of Object.keys(target) as Array<keyof MonitoringTarget>) {
    if (result.target[key] !== target[key]) throw Error('Identity mismatch');
  }
  const sample = observation.parse(result.sample);
  if (sample.at > now || (previous !== null && sample.at <= previous)) throw Error('Invalid sample order');
  return sample;
}
