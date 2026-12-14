import type { FullConfig } from '@playwright/test';

// Verify both the console URL and its API proxy before creating any test identities.
export default async function verifyStack(config: FullConfig) {
  const marker = process.env.CLOUDPILOT_E2E_ID;
  if (!marker && process.env.TEST_FINOPS === 'true')
    throw Error('Set CLOUDPILOT_E2E_ID on the disposable API and Playwright before running billing tests.');
  if (!marker) return;
  const base = config.projects[0]?.use.baseURL;
  if (!base) throw Error('Test console URL missing');
  const result = await fetch(new URL('/health', base), {
    headers: { 'x-cloudpilot-test': marker },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok || (await result.json()).testStack !== true)
    throw Error('Test API identity mismatch. No browser fixtures were created.');
}
