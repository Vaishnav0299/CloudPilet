import { observeWorker } from './telemetry.js';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { createDatabase } from '@cloudpilot/db';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { billingQueue, processBilling, scanBilling } from './billing-processor.js';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const { DATABASE_URL, REDIS_HOST, REDIS_PORT, REDIS_PASSWORD } = process.env;
if (!DATABASE_URL) throw Error('Billing requires DATABASE_URL');
const { db, pool } = createDatabase(DATABASE_URL);
const connection = {
  host: REDIS_HOST || '127.0.0.1',
  port: Number(REDIS_PORT || 6379),
  password: REDIS_PASSWORD || undefined,
};
const queue = new Queue(billingQueue, {
  connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false },
});
const adapter = new MockCloudProvider().billing;
const worker = new Worker(
  billingQueue,
  async (job) => {
    try {
      await processBilling(db, job.data, adapter);
    } catch {
      throw Error('Billing processing interrupted');
    }
  },
  { connection, concurrency: 3 },
);
const stopMetrics = observeWorker('billing', worker, queue);
const unavailable = () => console.error('Billing queue unavailable');
queue.on('error', unavailable);
worker.on('error', unavailable);
let scanning: Promise<void> | undefined;
function scan() {
  if (scanning) return;
  scanning = scanBilling(db, async (payload) => {
    await queue.add('import', payload, { jobId: payload.runId, removeOnComplete: true, removeOnFail: true });
  })
    .catch(() => console.error('Billing scan interrupted. Verify database migration and Redis.'))
    .finally(() => {
      scanning = undefined;
    });
}
const timer = setInterval(scan, 3000);
console.log('Billing worker listening on billing-sync');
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
