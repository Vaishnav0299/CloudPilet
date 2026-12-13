import { cloudSyncJobPayloadSchema, type CloudSyncJobPayload } from '@cloudpilot/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const CLOUD_SYNC_QUEUE_NAME = 'cloud-sync';

export type { CloudSyncJobPayload };

export interface SyncQueueProducer {
  enqueueSync(payload: CloudSyncJobPayload): Promise<string>;
  healthCheck(): Promise<{ healthy: boolean }>;
  close(): Promise<void>;
}

export class BullMqSyncQueueProducer implements SyncQueueProducer {
  private readonly connection: Redis;
  private readonly queue: Queue<CloudSyncJobPayload>;

  constructor(options: { host: string; port: number; password?: string }) {
    this.connection = new Redis({
      host: options.host,
      port: options.port,
      password: options.password || undefined,
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    this.queue = new Queue<CloudSyncJobPayload>(CLOUD_SYNC_QUEUE_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
          jitter: 0.2,
        },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    });
  }

  async enqueueSync(payload: CloudSyncJobPayload): Promise<string> {
    const validated = cloudSyncJobPayloadSchema.parse(payload);
    const job = await this.queue.add('sync-account', validated, {
      jobId: validated.syncRunId,
    });
    return job.id ?? validated.syncRunId;
  }

  async healthCheck(): Promise<{ healthy: boolean }> {
    try {
      const pong = await this.connection.ping();
      return { healthy: pong === 'PONG' };
    } catch {
      return { healthy: false };
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}
