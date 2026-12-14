import { observeWorker } from './telemetry.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createDatabase } from '@cloudpilot/db';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { CloudflareProviderAdapter } from '@cloudpilot/providers-cloudflare';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { cloudSyncJobPayloadSchema, redactString } from '@cloudpilot/shared';
import { OpenBaoSecretStore, openBaoConfigFromEnv } from '@cloudpilot/secrets';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadWorkerConfig } from './config.js';
import {
  CLOUD_SYNC_QUEUE_NAME,
  processSyncJob,
  type CloudSyncJobPayload,
} from './processor.js';
import { enqueueDueScheduledSyncs } from './scheduler.js';

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  if (process.env.CLOUDPILOT_USE_APPROLE === 'true') {
    const role = loadEnv({ path: resolve(here, '../../../infra/openbao/secrets/worker.env') });
    if (role.error || role.parsed?.OPENBAO_SECURITY_MODE !== 'hardened' ||
        !role.parsed.OPENBAO_ROLE_ID || !role.parsed.OPENBAO_SECRET_ID) {
      throw new Error('Missing or invalid worker AppRole file');
    }
  }
  loadEnv({ path: resolve(here, '../../../.env') });
  loadEnv();
  const config = loadWorkerConfig();
  const { db, pool } = createDatabase(config.DATABASE_URL);
  if (process.env.CLOUDPILOT_USE_APPROLE === 'true' && config.OPENBAO_SECURITY_MODE !== 'hardened') {
    throw new Error('AppRole mode requires hardened OpenBao');
  }
  const secretStore = new OpenBaoSecretStore({
    ...openBaoConfigFromEnv(config),
    expectedPolicy: 'cloudpilot-worker',
  });
  await secretStore.assertRuntimePolicy();

  const registry = new ProviderRegistry();
  registry.register(new MockCloudProvider());
  registry.register(new CloudflareProviderAdapter());

  const connection = new Redis({
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: config.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null,
  });

  const schedulerQueue = new Queue<CloudSyncJobPayload>(CLOUD_SYNC_QUEUE_NAME, { connection });
  let scan: Promise<void> | undefined;
  const schedulerTimer = setInterval(() => {
    if (scan) return;
    scan = enqueueDueScheduledSyncs({
      db,
      queue: {
        jobState: (id) => schedulerQueue.getJobState(id),
        enqueueSync: async (payload) => {
          const validated = cloudSyncJobPayloadSchema.parse(payload);
          const job = await schedulerQueue.add('sync-account', validated, {
            jobId: validated.syncRunId,
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000, jitter: 0.2 },
            removeOnComplete: { count: 200 },
            removeOnFail: { count: 500 },
          });
          return job.id ?? validated.syncRunId;
        },
      },
      intervalMinutes: config.SYNC_INTERVAL_MINUTES,
    }).then(() => undefined).catch((err) => {
      console.error(
        '[worker] Periodic sync scan failed:',
        err instanceof Error ? err.name : 'Unknown error',
      );
    }).finally(() => { scan = undefined; });
  }, 60_000);
  schedulerTimer.unref();

  const worker = new Worker<CloudSyncJobPayload>(
    CLOUD_SYNC_QUEUE_NAME,
    async (job) => {
      return processSyncJob(job.data, {
        db,
        secretStore,
        registry,
        redelivered: job.attemptsStarted > 1,
        retriesRemaining: job.attemptsMade + 1 < (job.opts.attempts ?? 1),
      });
    },
    {
      connection,
      concurrency: config.WORKER_CONCURRENCY,
    },
  );

  const stopMetrics = observeWorker('inventory', worker, schedulerQueue);
  worker.on('completed', (job, result) => {
    console.log(`[worker] Sync job ${job.id} completed:`, result);
  });

  worker.on('failed', (job, err) => {
    console.error(`[worker] Sync job ${job?.id} failed:`, redactString(err.message));
  });

  console.log(`CloudPilot worker listening on queue '${CLOUD_SYNC_QUEUE_NAME}'`);

  const shutdown = async () => {
    clearInterval(schedulerTimer);
    await scan;
    stopMetrics();
    await worker.close();
    await schedulerQueue.close();
    await connection.quit();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start CloudPilot worker:', err instanceof Error ? err.name : 'Startup error');
  process.exit(1);
});
