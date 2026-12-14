import { ProviderError, type MonitoringAdapter } from '@cloudpilot/provider-core';
import { metricKeys, metrics } from '@cloudpilot/shared';

export const mockMonitoring: MonitoringAdapter = {
  capabilities: {
    definitions: metricKeys.map((key) => ({ key, ...metrics[key] })),
    simulated: true,
    resourceHealth: true,
  },
  async collect({ target, at, scenario, signal }) {
    signal.throwIfAborted();
    if (scenario === 'failure' || scenario === 'denied')
      throw new ProviderError({
        providerId: 'mock',
        code: scenario === 'denied' ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
        message: 'Simulated collection failure',
      });
    let seed = Math.floor(at / 60000);
    for (const char of target.externalResource) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
    const high = scenario === 'high',
      missing = scenario === 'missing';
    return {
      target,
      sample: {
        at: scenario === 'delayed' ? at - 3 * 3600000 : at,
        health: missing ? 'unknown' : high ? 'degraded' : 'healthy',
        values: missing
          ? { cpu: null, memory: null, disk: null, network: null, availability: null }
          : {
              cpu: high ? 96 : 15 + (seed % 44),
              memory: high ? 94 : 32 + ((seed >>> 5) % 38),
              disk: high ? 92 : 24 + ((seed >>> 9) % 41),
              network: 5024 + (seed % 231000),
              availability: 100,
            },
      },
    };
  },
};
