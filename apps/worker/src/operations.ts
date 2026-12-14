import { observeWorker } from './telemetry.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createDatabase } from '@cloudpilot/db';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { OpenBaoSecretStore, openBaoConfigFromEnv } from '@cloudpilot/secrets';
import { loadWorkerConfig } from './config.js';
import { dispatchOperations, operationsQueueName, processOperation, recoverOperations } from './operation-processor.js';

async function start() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  if (process.env.CLOUDPILOT_USE_APPROLE === 'true') {
    const role = config({ path: resolve(root, 'infra/openbao/secrets/operations.env') });
    if (role.error || !role.parsed?.OPENBAO_ROLE_ID || !role.parsed.OPENBAO_SECRET_ID) throw new Error('Missing role');
  }
  config({ path: resolve(root, '.env') });
  const env = loadWorkerConfig();
  if (env.OPENBAO_SECURITY_MODE !== 'hardened') throw new Error('Hardened OpenBao required');
  const store = new OpenBaoSecretStore({ ...openBaoConfigFromEnv(env), expectedPolicy: 'cloudpilot-operations' });
  await store.assertRuntimePolicy();
  if (!(await store.getRealProviderReadiness()).ready) throw new Error('Vault unavailable');
  const registry = new ProviderRegistry();
  registry.register(new MockCloudProvider());
  const { db, pool } = createDatabase(env.DATABASE_URL);
  const options = { host: env.REDIS_HOST, port: env.REDIS_PORT, password: env.REDIS_PASSWORD || undefined };
  const connection = new Redis({ ...options, maxRetriesPerRequest: null });
  const queue = new Queue(operationsQueueName, { connection: { ...options, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
  const worker = new Worker(operationsQueueName, async job => {
    try { await processOperation(job.data, { db, store, registry }); }
    catch { throw new Error('Operation processing failed'); }
  }, { concurrency: env.WORKER_CONCURRENCY, connection });
  const stopMetrics = observeWorker('operations', worker, queue);
  const unavailable = () => console.error('Operation queue unavailable');
  connection.on('error', unavailable);
  queue.on('error', unavailable);
  worker.on('error', unavailable);
  let scanning: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (scanning) return;
    scanning = (async () => {
      await recoverOperations(db);
      await dispatchOperations(db, async payload => {
        await queue.add('execute', payload, { jobId: payload.operationId, attempts: 1,
          removeOnComplete: true, removeOnFail: true });
      });
    })().catch(() => console.error('Operation scan interrupted')).finally(() => { scanning = undefined; });
  }, 1000);
  console.log('Operations worker ready on resource-operations');
  const shutdown = async () => {
    clearInterval(timer);
    await scanning;
    stopMetrics();
    await worker.close();
    await queue.close();
    await connection.quit();
    await pool.end();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
start().catch(() => {
  console.error('Operations worker needs its own hardened OpenBao role and configured dependencies.');
  process.exitCode = 1;
});
