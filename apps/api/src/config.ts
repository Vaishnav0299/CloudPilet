import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WEB_ORIGIN: z.string().url().regex(/^https?:\/\//i).default('http://127.0.0.1:5173'),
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
  OPENBAO_MOUNT: z.string().min(1).default('secret'),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32)
    .default('dev-only-replace-with-32-byte-random-secret-value'),
  BETTER_AUTH_URL: z.string().url().default('http://127.0.0.1:3001'),
  SYNC_STALE_AFTER_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
});

export type ApiConfig = ReturnType<typeof loadApiConfig>;

export function loadApiConfig(env: Record<string, string | undefined> = process.env) {
  const config = envSchema.parse(env);
  const url = new URL(config.WEB_ORIGIN);
  const webOrigins = [url.origin];
  if (config.NODE_ENV === 'development' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
    url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    webOrigins.push(url.origin);
  }
  return { ...config, webOrigins };
}
