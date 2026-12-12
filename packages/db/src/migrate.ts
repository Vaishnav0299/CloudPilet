import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client.js';

const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(here, '../../../.env') });
loadEnv();

const migrationsFolder = resolve(here, '../drizzle');

async function main() {
  const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DIRECT_DATABASE_URL or DATABASE_URL environment variable is required');
  }

  const { db, pool } = createDatabase(connectionString);
  try {
    await migrate(db, { migrationsFolder });
    console.log('CloudPilot database migrations applied successfully.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Database migration failed:', err);
  process.exit(1);
});
