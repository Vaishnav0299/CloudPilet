import { test, expect } from '@playwright/test';

test('workspace metrics, alert recovery and approved uptime checks', async ({ page }) => {
  test.skip(
    process.env.TEST_MONITORING !== 'true',
    'Requires disposable monitoring workers and uptime fixture',
  );
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const api = page.request,
    key = Date.now();
  const user = await api.post('/api/auth/sign-up/email', {
    data: {
      name: 'Monitoring owner',
      email: 'metrics-' + key + '@cloudpilot.test',
      password: 'LocalSimulated123!',
    },
  });
  expect(user.status()).toBe(200);
  const ws = await api.post('/api/workspaces', {
    data: { name: 'Observability lab', slug: 'monitoring-' + key },
  });
  expect(ws.status()).toBe(201);
  const root = '/api/workspaces/' + (await ws.json()).id;
  const account = await api.post(root + '/cloud-accounts', {
    data: {
      providerId: 'mock',
      displayName: 'Sandbox',
      credentials: { environment: 'sandbox', scenario: 'healthy', apiToken: 'local-fixture-' + key },
    },
  });
  expect(account.status()).toBe(201);
  await expect
    .poll(async () => (await (await api.get(root + '/resources')).json()).totalCount, { timeout: 25000 })
    .toBe(6);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  const visible = (text: string) =>
    expect(page.getByText(text, { exact: true }).first()).toBeVisible({ timeout: 20000 });
  const capture = async (name: string) => {
    if (process.env.PHASE5_EVIDENCE)
      await page.screenshot({
        path: process.env.PHASE5_EVIDENCE + '/monitoring-' + name + '.png',
        fullPage: true,
      });
  };
  await page.goto('/');
  await click('Monitoring Overview');
  await expect(page.getByText(/No monitors yet/)).toBeVisible();
  await click('Resource Monitoring');
  await page.getByRole('combobox', { name: 'Provider', exact: true }).selectOption('mock');
  await page.getByLabel('Mock scenario').selectOption('normal');
  await click('Start monitoring');
  await visible('healthy');
  await capture('resource');
  await click('Alert Rules');
  await page.getByLabel('Consecutive checks').fill('1');
  await click('Create rule');
  await visible('Awaiting evaluation');
  async function scenario(s: string) {
    await click('Monitoring Settings');
    await page.getByLabel('Mock scenario').selectOption(s);
    await click('Save settings');
    await visible('Request accepted');
  }
  await scenario('high');
  await click('Monitoring Overview');
  await visible('96%');
  await capture('overview');
  await click('Alerts');
  await visible('firing');
  await click('Mark read');
  await visible('Read');
  await scenario('normal');
  await click('Alerts');
  await visible('resolved');
  await expect(page.getByText(/Recovered · High CPU/)).toBeVisible();
  await capture('alerts');
  await click('Infrastructure Metrics');
  await page.getByLabel('Time range').selectOption('1');
  await expect(page.getByRole('cell', { name: '96%' })).toBeVisible({ timeout: 15000 });
  await capture('metrics');
  await scenario('missing');
  await click('Monitoring Overview');
  await visible('Missing data');
  await expect(page.getByText(/Latest run missing/)).toBeVisible();
  await expect(page.getByText('No data', { exact: true })).toHaveCount(5);
  await expect(page.getByText('0%', { exact: true })).toHaveCount(0);
  await capture('missing');
  await click('Uptime');
  await page.getByLabel('Expected HTTP status').fill('204');
  await click('Add uptime check');
  await visible('unavailable');
  await click('Monitoring Settings');
  await page.getByLabel('Expected HTTP status').fill('200');
  await page.getByRole('button', { name: 'Save settings' }).last().click();
  await visible('Request accepted');
  await click('Uptime');
  await visible('Recovered');
  await visible('12 ms');
  await capture('uptime');
  expect(await (await api.get(root + '/monitoring/summary')).text()).not.toMatch(
    /local-fixture-|secretRef|credentialVersion/,
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});
