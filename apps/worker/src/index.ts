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
  loadEnv({ path: resolve(here, '../../../.env') });
  loadEnv();
  const config = loadWorkerConfig();
  const { db, pool } = createDatabase(config.DATABASE_URL);
  const secretStore = new OpenBaoSecretStore(openBaoConfigFromEnv(config));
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
  const schedulerTimer =
    config.SYNC_INTERVAL_MINUTES > 0
      ? setInterval(() => {
          void enqueueDueScheduledSyncs({
            db,
            queue: {
              enqueueSync: async (payload) => {
                const validated = cloudSyncJobPayloadSchema.parse(payload);
                const job = await schedulerQueue.add('sync-account', validated, {
                  jobId: validated.syncRunId,
                });
                return job.id ?? validated.syncRunId;
              },
            },
            intervalMinutes: config.SYNC_INTERVAL_MINUTES,
          }).catch((err) => {
            console.error(
              '[worker] Periodic sync scan failed:',
              redactString(err instanceof Error ? err.message : String(err)),
            );
          });
        }, 60_000)
      : null;
  schedulerTimer?.unref();

  const worker = new Worker<CloudSyncJobPayload>(
    CLOUD_SYNC_QUEUE_NAME,
    async (job) => {
      return processSyncJob(job.data, {
        db,
        secretStore,
        registry,
      });
    },
    {
      connection,
      concurrency: config.WORKER_CONCURRENCY,
    },
  );

  worker.on('completed', (job, result) => {
    console.log(`[worker] Sync job ${job.id} completed:`, result);
  });

  worker.on('failed', (job, err) => {
    console.error(`[worker] Sync job ${job?.id} failed:`, redactString(err.message));
  });

  console.log(`CloudPilot worker listening on queue '${CLOUD_SYNC_QUEUE_NAME}'`);

  const shutdown = async () => {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
    }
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
  console.error('Failed to start CloudPilot worker:', err);
  process.exit(1);
});
