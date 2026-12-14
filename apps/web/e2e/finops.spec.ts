import { expect, test } from '@playwright/test';

test('mock payer, synchronized overview, cost filters and advisory alerts', async ({ page }) => {
  test.skip(process.env.TEST_FINOPS !== 'true', 'Requires an isolated database and billing worker');
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const key = Date.now();
  const api = page.request;
  const res = await api.post('/api/auth/sign-up/email', {
    data: {
      name: 'Finance owner',
      email: 'billing-' + key + '@cloudpilot.test',
      password: 'LocalOnly-Test-123!',
    },
  });
  expect(res.status()).toBe(200);
  const ws = await api.post('/api/workspaces', { data: { name: 'Finance lab', slug: 'finance-' + key } });
  expect(ws.status()).toBe(201);
  const root = '/api/workspaces/' + (await ws.json()).id;
  const cloud = await api.post(root + '/cloud-accounts', {
    data: {
      providerId: 'mock',
      displayName: 'Engineering sandbox',
      credentials: { apiToken: 'test-finance-' + key, environment: 'sandbox' },
    },
  });
  expect(cloud.status()).toBe(201);
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  const capture = async (name: string) => {
    if (process.env.PHASE4_EVIDENCE)
      await page.screenshot({ path: process.env.PHASE4_EVIDENCE + '/' + name + '.png', fullPage: true });
  };
  await page.goto('/');
  await button('FinOps overview').click();
  await expect(page.getByText(/No billing accounts connected/)).toBeVisible();
  await expect(button('Invoices')).toBeDisabled();
  await expect(button('Reports')).toBeDisabled();
  await button('Billing Accounts').click();
  await page.getByLabel('Mock payer ID').fill('engineering-lab');
  await page.getByLabel('Engineering sandbox').check();
  await button('Add billing account').click();
  await expect(page.getByText('succeeded', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/1 mapped/)).toBeVisible();
  await button('FinOps overview').click();
  await expect(page.getByRole('img', { name: /Daily costs/ })).toBeVisible();
  await expect(page.getByText('Compute', { exact: true }).last()).toBeVisible();
  await capture('finops-overview');
  await button('Cost Explorer').click();
  await page.getByLabel('Group by').selectOption('category');
  await page
    .getByRole('combobox', { name: 'Billing account', exact: true })
    .selectOption({ label: 'engineering-lab' });
  await button('Apply filters').click();
  await expect(page.getByRole('cell', { name: 'usage', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: /hours/ })).toBeVisible();
  await capture('finops-explorer');
  await page.getByLabel('Cost measure').selectOption('list');
  await button('Apply filters').click();
  await expect(page.getByText(/charges lack the selected cost measure/)).toBeVisible();
  await button('Budgets').click();
  await page.getByLabel('Budget name').fill('Sandbox limit');
  // Set the limit just below this month's synchronized amount, regardless of the UTC test date.
  const response = await api.get(root + '/finops/runs');
  const latest = (await response.json()).items[0];
  const today = new Date(Date.parse(latest.end) - 86400000).toISOString().slice(0, 10);
  const costs = await api.get(root + '/finops/costs?start=' + today.slice(0, 7) + '-01&end=' + latest.end);
  const [whole, fraction] = (await costs.json()).summary.total.split('.');
  const cents = BigInt(whole) * 100n + BigInt((fraction ?? '').padEnd(2, '0'));
  await page.getByLabel('Spending limit').fill(String((cents * 9n) / 1000n));
  await page.getByLabel('Thresholds (%)').fill('50,100');
  await button('Create budget').click();
  await expect(page.getByText(/Sandbox limit reached 100%/)).toBeVisible();
  await button('Mark read').click();
  await expect(page.getByText('Read', { exact: true })).toBeVisible();
  await capture('finops-budgets');
  await button('Billing Accounts').click();
  await button('Sync now').click();
  await expect(page.getByRole('cell', { name: 'succeeded', exact: true })).toHaveCount(2, { timeout: 30000 });
  await button('Budgets').click();
  await expect(page.getByText(/Sandbox limit reached/)).toHaveCount(2);
  await button('Usage and Credits').click();
  await expect(page.getByText(/Applied credits appear/)).toBeVisible();
  await button('FinOps overview').click();
  await expect(page.getByText('1 unread', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    'test-finance-',
  );
});
