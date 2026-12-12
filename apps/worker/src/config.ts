import { z } from 'zod';

const workerEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://cloudpilot:cloudpilot_dev_password@127.0.0.1:5433/cloudpilot'),
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_PASSWORD: z.string().optional(),
  OPENBAO_ADDR: z.string().url().default('http://127.0.0.1:8200'),
  OPENBAO_SECURITY_MODE: z.enum(['dev', 'hardened']).default('dev'),
  OPENBAO_TOKEN: z.string().min(1).optional(),
  OPENBAO_ROLE_ID: z.string().min(1).optional(),
  OPENBAO_SECRET_ID: z.string().min(1).optional(),
  OPENBAO_CACERT: z.string().min(1).optional(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(4),
  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(15),
});

export type WorkerConfig = z.infer<typeof workerEnvSchema>;

export function loadWorkerConfig(
  env: Record<string, string | undefined> = process.env,
): WorkerConfig {
  return workerEnvSchema.parse(env);
}
