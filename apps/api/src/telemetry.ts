import { monitoringEnabled, sql, startMetrics, watchMonitoring, type Database } from '@cloudpilot/db';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps } from './context.js';

let requests = 0,
  errors = 0,
  seconds = 0;
export const observeRequest: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  try {
    await next();
  } finally {
    requests++;
    seconds += (performance.now() - start) / 1000;
    if (c.error || c.res.status >= 400) errors++;
  }
};
export function observeApi(
  db: Database,
  secretStore: AppDeps['secretStore'],
  syncQueue: AppDeps['syncQueue'],
) {
  if (!monitoringEnabled()) return () => {};
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await watchMonitoring(db);
    } catch {
      console.warn('Monitoring alert evaluation unavailable');
    } finally {
      busy = false;
    }
  }, 30000);
  timer.unref();
  const stop = startMetrics('api', async () => {
    const [postgres, redis, bao] = await Promise.all([
      db.execute(sql`SELECT 1`).then(
        () => 1,
        () => 0,
      ),
      syncQueue.healthCheck().then(
        (r) => Number(r.healthy),
        () => 0,
      ),
      secretStore.healthCheck().then(
        (r) => Number(r.healthy),
        () => 0,
      ),
    ]);
    return {
      api_requests_total: requests,
      api_request_duration_seconds_sum: seconds,
      api_request_duration_seconds_count: requests,
      api_errors_total: errors,
      postgres_up: postgres,
      redis_up: redis,
      openbao_ready: bao,
    };
  });
  return () => {
    clearInterval(timer);
    stop();
  };
}
