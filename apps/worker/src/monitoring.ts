import { observeWorker } from './telemetry.js';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { createDatabase } from '@cloudpilot/db';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { collectMonitoring, monitorQueue, pruneMonitoring, scanMonitoring } from './monitor-processor.js';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const { DATABASE_URL, REDIS_HOST, REDIS_PORT, REDIS_PASSWORD } = process.env;
if (!DATABASE_URL) throw Error('Monitoring requires DATABASE_URL');
const retention = Number(process.env.MONITORING_RETENTION_DAYS ?? 7);
if (!Number.isInteger(retention) || retention < 1 || retention > 30)
  throw Error('Monitoring retention must be 1 to 30 days');
const { db, pool } = createDatabase(DATABASE_URL);
const connection = {
  host: REDIS_HOST || '127.0.0.1',
  port: Number(REDIS_PORT || 6379),
  password: REDIS_PASSWORD || undefined,
};
const queue = new Queue(monitorQueue, {
  connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false },
});
const provider = new MockCloudProvider().monitoring;
const worker = new Worker(
  monitorQueue,
  async (job) => {
    try {
      await collectMonitoring(db, job.data, provider);
    } catch {
      throw Error('Monitoring job interrupted');
    }
  },
  { connection, concurrency: 2, limiter: { max: 10, duration: 1000 } },
);
const stopMetrics = observeWorker('monitoring', worker, queue);
const issue = () => console.error('Monitoring dependency unavailable');
worker.on('error', issue);
queue.on('error', issue);
let scanning: Promise<void> | undefined;
let nextCleanup = 0;
function scan() {
  if (scanning) return;
  scanning = (async () => {
    await scanMonitoring(db, async (job) => {
      await queue.add('collect', job, { jobId: job.runId, removeOnComplete: true, removeOnFail: true });
    });
    if (Date.now() >= nextCleanup) {
      nextCleanup = Date.now() + 3600000;
      await pruneMonitoring(db, retention);
    }
  })()
    .catch(issue)
    .finally(() => {
      scanning = undefined;
    });
}
const timer = setInterval(scan, 2000);
console.log('Monitoring worker listening on monitoring');
async function shutdown() {
  clearInterval(timer);
  await scanning;
  stopMetrics();
  await worker.close();
  await queue.close();
  await pool.end();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
