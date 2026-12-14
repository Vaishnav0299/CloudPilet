import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const systemChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/verify-stack.ts',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173',
    ...(existsSync(systemChrome) ? { channel: 'chrome' as const } : {}),
    headless: true,
    trace: 'retain-on-failure',
  },
});
