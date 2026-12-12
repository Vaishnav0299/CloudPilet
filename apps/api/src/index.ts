import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createDatabase } from '@cloudpilot/db';
import { ProviderRegistry } from '@cloudpilot/provider-core';
import { CloudflareProviderAdapter } from '@cloudpilot/providers-cloudflare';
import { MockCloudProvider } from '@cloudpilot/providers-mock';
import { OpenBaoSecretStore, openBaoConfigFromEnv } from '@cloudpilot/secrets';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { loadApiConfig } from './config.js';
import { BullMqSyncQueueProducer } from './queue.js';

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnv({ path: resolve(here, '../../../.env') });
  loadEnv();
  const config = loadApiConfig();
  const { db, pool } = createDatabase(config.DATABASE_URL);
  const secretStore = new OpenBaoSecretStore(openBaoConfigFromEnv(config));
  await secretStore.assertRuntimePolicy();

  const registry = new ProviderRegistry();
  registry.register(new MockCloudProvider());
  registry.register(new CloudflareProviderAdapter());

  const syncQueue = new BullMqSyncQueueProducer({
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    password: config.REDIS_PASSWORD,
  });

  const auth = createAuth({
    db,
    secret: config.BETTER_AUTH_SECRET,
    baseUrl: config.BETTER_AUTH_URL,
    trustedOrigins: [config.WEB_ORIGIN],
  });

  const app = createApp({
    db,
    auth,
    secretStore,
    registry,
    syncQueue,
    config,
  });

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.API_HOST,
      port: config.API_PORT,
    },
    (info) => {
      console.log(`CloudPilot API listening on http://${config.API_HOST}:${info.port}`);
    },
  );

  const shutdown = async () => {
    server.close();
    await syncQueue.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start CloudPilot API:', err);
  process.exit(1);
});
