import { expect, test } from '@playwright/test';

test('scoped simulation, approval, verification and interrupted operation reconciliation', async ({ page }) => {
  test.skip(process.env.TEST_MANAGEMENT !== 'true', 'Requires isolated TLS OpenBao and the operations worker');
  test.setTimeout(120_000);
  const key = Date.now();
  const api = page.request;
  const user = await api.post('/api/auth/sign-up/email', {
    data: { name: 'Management owner', email: `operations-${key}@cloudpilot.test`, password: 'LocalSimulated123!' },
  });
  expect(user.status()).toBe(200);
  const ws = await api.post('/api/workspaces', { data: { name: 'Simulation lab', slug: 'lab-' + key } });
  expect(ws.status()).toBe(201);
  const root = '/api/workspaces/' + (await ws.json()).id;
  const connected = await api.post(root + '/cloud-accounts', { data: {
    providerId: 'mock', displayName: 'Development sandbox',
    credentials: { apiToken: 'local-fixture-' + key, environment: 'sandbox', scenario: 'healthy' },
  } });
  expect(connected.status()).toBe(201);
  await expect.poll(async () => (await (await api.get(root + '/resources')).json()).totalCount, { timeout: 20000 }).toBe(6);
  await page.goto('/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  const capture = async (name: string) => {
    if (process.env.PHASE3_EVIDENCE) await page.screenshot({ path: process.env.PHASE3_EVIDENCE + '/' + name + '.png', fullPage: true });
  };
  await click('Management access');
  await click('Enable access');
  await expect(page.getByText(/Enabled · v1/)).toBeVisible();
  const inspect = async () => {
    await click('Compute');
    await page.getByRole('row').filter({ hasText: 'sandbox-api-01' }).getByRole('button', { name: 'Inspect' }).click();
  };
  await inspect();
  await click('Stop server');
  await click('Preview operation');
  const request = page.getByRole('button', { name: 'Request approval', exact: true });
  await expect(request).toBeDisabled();
  await page.getByLabel('I confirm this simulated operation').check();
  await capture('operation-preview');
  await request.click();
  await expect(page.getByText(/submitted. See Approval requests/)).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Approval requests');
  await click('Review');
  await page.getByLabel('I reviewed the exact configuration').check();
  await capture('operation-approval');
  await click('Approve operation');
  await expect(page.getByText(/succeeded · mock/)).toBeVisible({ timeout: 20000 });
  await page.keyboard.press('Escape');
  await inspect();
  await click('Start server');
  await page.getByLabel('Simulation', { exact: false }).selectOption('interrupted');
  await click('Preview operation');
  await page.getByLabel('I confirm this simulated operation').check();
  await page.getByLabel('I acknowledge possible costs').check();
  await click('Submit operation');
  await expect(page.getByText(/submitted. See Operations history/)).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Operations history');
  await expect(page.getByText('worker interrupted')).toBeVisible({ timeout: 20000 });
  await capture('operations-history');
  await click('Review');
  await click('Reconcile outcome');
  await expect(page.getByText(/succeeded · mock/)).toBeVisible({ timeout: 20000 });
  await page.keyboard.press('Escape');
  const accountId = (await (await api.get(root + '/cloud-accounts')).json()).items[0].id;
  expect((await api.post(root + '/cloud-accounts/' + accountId + '/sync', { data: {} })).ok()).toBe(true);
  await expect.poll(async () => (await (await api.get(root + '/cloud-accounts')).json()).items[0].status,
    { timeout: 20000 }).toBe('connected');
  const resource = (await (await api.get(root + '/resources?search=sandbox-api-01')).json()).items[0];
  expect(resource.status).toBe('active');
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('local-fixture-');
});
