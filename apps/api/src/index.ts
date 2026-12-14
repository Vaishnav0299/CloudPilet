import { observeApi } from './telemetry.js';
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
  if (process.env.CLOUDPILOT_USE_APPROLE === 'true') {
    const role = loadEnv({ path: resolve(here, '../../../infra/openbao/secrets/api.env') });
    if (role.error || role.parsed?.OPENBAO_SECURITY_MODE !== 'hardened' ||
        !role.parsed.OPENBAO_ROLE_ID || !role.parsed.OPENBAO_SECRET_ID) {
      throw new Error('Missing or invalid api AppRole file');
    }
  }
  loadEnv({ path: resolve(here, '../../../.env') });
  loadEnv();
  const config = loadApiConfig();
  const { db, pool } = createDatabase(config.DATABASE_URL);
  if (process.env.CLOUDPILOT_USE_APPROLE === 'true' && config.OPENBAO_SECURITY_MODE !== 'hardened') {
    throw new Error('AppRole mode requires hardened OpenBao');
  }
  const secretStore = new OpenBaoSecretStore({
    ...openBaoConfigFromEnv(config),
    expectedPolicy: 'cloudpilot-api',
  });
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
    trustedOrigins: config.webOrigins,
  });

  const app = createApp({
    db,
    auth,
    secretStore,
    registry,
    syncQueue,
    config,
  });

  const stopMetrics = observeApi(db, secretStore, syncQueue);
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
    stopMetrics();
    server.close();
    await syncQueue.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start CloudPilot API:', err instanceof Error ? err.name : 'Startup error');
  process.exit(1);
});
