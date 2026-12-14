import { test, expect } from '@playwright/test';

test('simulated posture, findings, IAM review, controls, policy and recovery', async ({ page }) => {
  test.skip(process.env.TEST_SECURITY !== 'true', 'Requires disposable mock security worker');
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const api = page.request,
    key = Date.now();
  const user = await api.post('/api/auth/sign-up/email', {
    data: {
      name: 'Security owner',
      email: 'posture-' + key + '@cloudpilot.test',
      password: 'LocalSimulated123!',
    },
  });
  expect(user.status()).toBe(200);
  const ws = await api.post('/api/workspaces', {
    data: { name: 'Security lab', slug: 'security-' + key },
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
    if (process.env.PHASE6_EVIDENCE)
      await page.screenshot({
        path: process.env.PHASE6_EVIDENCE + '/security-' + name + '.png',

        fullPage: true,
      });
  };
  await page.goto('/');
  await click('Security Overview');
  await expect(page.getByText(/No assessments yet/)).toBeVisible();
  await click('Run assessment');
  await visible('succeeded');
  await visible('Simulated · Mock Cloud');
  await capture('overview');
  await click('Mark read');
  await visible('Read');
  await click('View findings');
  await page.getByRole('combobox', { name: 'Severity' }).selectOption('critical');
  await click('Review finding');
  await visible('Advisory remediation');
  await click('Acknowledge');
  await expect(page.getByRole('article').getByText('acknowledged', { exact: true }).first()).toBeVisible();
  await capture('findings');
  await click('Security Assessment History');
  await visible('Assessment runs');
  await expect(page.getByText(/Simulated · mixed · manual/)).toBeVisible();
  await capture('history');
  await click('Compliance Controls');
  await visible('CloudPilot technical controls 1.0');
  await expect(page.getByText(/CP1-AGE/)).toBeVisible();
  await capture('controls');
  await click('Credential Security');
  await visible('Simulated identities and roles');
  await expect(page.getByText(/sandbox-operator/)).toBeVisible();
  await capture('credentials');
  await click('Security Policies');
  await page.getByLabel('Expiration warning (days)').fill('21');
  await click('Save policy');
  await visible('Workspace policy · v2');
  await capture('policy');
  await click('Security Overview');
  await expect(page.getByText(/Stale assessment/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Assessment fixture' }).selectOption('compliant');
  await expect
    .poll(
      async () =>
        Date.now() -
          Date.parse(
            (
              await (
                await api.get(
                  root +
                    '/security/overview?accountId=' +
                    (await (await api.get(root + '/security/capabilities')).json()).items[0].id,
                )
              ).json()
            ).latest.createdAt,
          ) >
        5500,
      { timeout: 12000 },
    )
    .toBe(true);
  await click('Run assessment');
  await expect(page.getByText(/Simulated · compliant · Policy v2/)).toBeVisible({ timeout: 20000 });
  await visible('succeeded');
  await visible('100/100');
  await click('Security Findings');
  await page.getByRole('combobox', { name: 'Finding status' }).selectOption('resolved');
  await expect(page.getByRole('article').getByText('resolved', { exact: true }).first()).toBeVisible();
  expect(await (await api.get(root + '/security/findings')).text()).not.toMatch(
    /local-fixture-|secretRef|openbao:|credentialVersion/,
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});
