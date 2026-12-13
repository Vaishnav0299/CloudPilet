import { expect, test } from '@playwright/test';

test.describe('CloudPilot live console E2E', () => {
  test('exercises full onboarding, worker sync, disconnected/reconnect, RBAC, theme toggle, and mobile responsiveness', async ({
    page,
    browser,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('403')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    const unique = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const ownerEmail = `owner-${unique}@cloudpilot.test`;
    const viewerEmail = `viewer-${unique}@cloudpilot.test`;
    const password = 'Password123!';

    // 1. Register viewer user in isolated context
    const viewerContext = await browser.newContext();
    const viewerPage = await viewerContext.newPage();
    await viewerPage.goto('/');
    await viewerPage.getByRole('button', { name: 'Need an account? Register' }).click();
    await viewerPage.getByLabel('Full name').fill('Viewer Operator');
    await viewerPage.getByLabel('Work email').fill(viewerEmail);
    await viewerPage.getByLabel('Password').fill(password);
    await viewerPage.getByRole('button', { name: 'Create account' }).click();
    await expect(
      viewerPage.getByRole('heading', { name: 'Create your first workspace', exact: true }),
    ).toBeVisible();

    // 2. Owner registers, tests auth toggle, creates workspace, verifies empty state
    await page.goto('/');
    await page.getByRole('button', { name: 'Need an account? Register' }).click();
    await page.getByRole('button', { name: 'Already registered? Sign in' }).click();
    await page.getByRole('button', { name: 'Need an account? Register' }).click();
    await page.getByLabel('Full name').fill('Owner Admin');
    await page.getByLabel('Work email').fill(ownerEmail);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(
      page.getByRole('heading', { name: 'Create your first workspace', exact: true }),
    ).toBeVisible();
    await page.getByLabel('Workspace name').fill(`Platform ${unique}`);
    await page.getByRole('button', { name: 'Create workspace' }).click();

    await expect(
      page.getByRole('heading', { name: 'Resource Inventory', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('No cloud accounts connected yet')).toBeVisible();

    // 3. Create a second workspace via header dialog and switch back
    await page.getByRole('button', { name: 'New workspace' }).click();
    await page.getByLabel('Workspace name').fill(`Sandbox ${unique}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByLabel('Active workspace')).toContainText(`Sandbox ${unique}`);
    const firstOptionValue = await page
      .getByLabel('Active workspace')
      .locator('option')
      .first()
      .getAttribute('value');
    if (firstOptionValue) {
      await page.getByLabel('Active workspace').selectOption(firstOptionValue);
    }

    // 4. Onboard healthy Mock Cloud account (with rate_limited_once to verify retry recovery)
    await page.getByRole('button', { name: 'Cloud Accounts', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Cloud Accounts', exact: true })).toBeVisible();
    await expect(page.getByText('Mock Cloud', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Connect cloud account', exact: true }).first().click();
    const secretToken = `mock_e2e_secret_${unique}`;
    await page.getByLabel('Display name').fill('Mock Sandbox E2E');
    await page.getByLabel('Read-only API token').fill(secretToken);
    await page.getByLabel('Simulation scenario').selectOption('rate_limited_once');
    await page.getByRole('button', { name: 'Review connection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Connect account', exact: true }).click();

    await expect(page.getByText('Connected "Mock Sandbox E2E"')).toBeVisible();
    await expect(page.getByText('OpenBao KV ref').first()).toBeVisible();
    await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });

    // Exercise Validate and manual Sync buttons
    await page.getByRole('button', { name: 'Validate', exact: true }).first().click();
    await expect(page.getByText(/Health check completed/i)).toBeVisible();

    await page.getByRole('button', { name: 'Sync', exact: true }).first().click();
    await expect(page.getByText(/Sync run .* queued/i)).toBeVisible();
    await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('By category')).toBeVisible();
    await expect(page.getByText('Connected accounts').locator('..').getByText('1')).toBeVisible();
    await expect(page.getByText('Resources', { exact: true }).locator('..').getByText('6')).toBeVisible();
    if (process.env.CLOUDPILOT_SCREENSHOT_DIR) {
      await page.screenshot({ path: `${process.env.CLOUDPILOT_SCREENSHOT_DIR}/overview.png`, fullPage: true });
    }
    await page.getByRole('button', { name: 'Infrastructure', exact: true }).click();
    await page.getByRole('button', { name: 'View 6 resources' }).click();
    await expect(page.getByLabel('Account', { exact: true })).not.toHaveValue('');
    await page.getByLabel('Region', { exact: true }).fill('us-east-1');
    await page.getByLabel('Tag', { exact: true }).fill('tier=app');
    await page.getByLabel('Sort by').selectOption('name');
    await expect(page.getByText('sandbox-api-01').first()).toBeVisible();
    await expect(page.getByText('sandbox-postgres-main').first()).not.toBeVisible();
    await page.getByRole('button', { name: 'Cloud Accounts', exact: true }).click();

    // 5. Onboard second Mock account that fails auth on sync -> surfaces Disconnected & Stale states
    await page.getByRole('button', { name: 'Connect cloud account', exact: true }).first().click();
    await page.getByLabel('Display name').fill('Mock Disconnected E2E');
    await page.getByLabel('Read-only API token').fill(`mock_fail_${unique}`);
    await page.getByLabel('Simulation scenario').selectOption('auth_failed_on_sync');
    await page.getByRole('button', { name: 'Review connection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Connect account', exact: true }).click();

    await expect(page.getByText('Disconnected', { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('button', { name: 'Reconnect', exact: true }).first()).toBeVisible();

    // 6. Verify Resources filters, detail modal, Disconnected & Stale banners, and no secret leaks
    await page.getByRole('button', { name: 'Resource Inventory', exact: true }).click();
    await expect(page.getByText('sandbox-core-vpc').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/1 cloud account is disconnected/i)).toBeVisible();
    await expect(page.getByText(/stale data from 1 account/i)).toBeVisible();

    await page.getByLabel('Search').fill('postgres');
    await expect(page.getByText('sandbox-postgres-main').first()).toBeVisible();
    await page.getByLabel('Search').fill('');
    await page.getByLabel('Kind').selectOption('database');
    await expect(page.getByText('sandbox-postgres-main').first()).toBeVisible();
    await page.getByLabel('Kind').selectOption('');

    await page.getByRole('button', { name: 'Inspect', exact: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Sanitized Provider Metadata')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain(secretToken);

    // 7. Reconnect and Disconnect test account
    await page.getByRole('button', { name: 'Cloud Accounts', exact: true }).click();
    await page.getByRole('button', { name: 'Reconnect', exact: true }).first().click();
    await page.getByLabel('Replacement API token').fill(`mock_fail_${unique}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save & sync', exact: true }).click();
    await expect(page.getByText(/Updated credentials in OpenBao/i)).toBeVisible();

    await page.getByRole('button', { name: 'Disconnect Mock Disconnected E2E', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect account', exact: true }).click();
    await expect(page.getByText(/purged from OpenBao/i)).toBeVisible();

    // 8. Inspect Sync Runs and Audit Log (including Refresh actions)
    await page.getByRole('button', { name: 'Sync Runs', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText('Succeeded', { exact: true }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Audit Logs', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText('cloud_account.onboarded').first()).toBeVisible();

    // 9. Add Viewer user, test RBAC permission-denied panel, update role, and remove member
    await page.getByRole('button', { name: 'Members & RBAC', exact: true }).click();
    await page.getByLabel('Add registered user by email').fill(viewerEmail);
    await page.getByLabel('Role').selectOption('viewer');
    await page.getByRole('button', { name: 'Add member', exact: true }).click();
    await expect(page.getByRole('table').getByText(viewerEmail)).toBeVisible();

    await viewerPage.reload();
    await expect(
      viewerPage.getByRole('heading', { name: 'Resource Inventory', exact: true }),
    ).toBeVisible();
    await viewerPage.getByRole('button', { name: 'Audit Logs', exact: true }).click();
    await expect(
      viewerPage.getByRole('heading', { name: 'Permission denied', exact: true }),
    ).toBeVisible();
    await viewerContext.close();

    await page.getByLabel(`Role for ${viewerEmail}`, { exact: true }).selectOption('operator');
    await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
    await expect(page.getByRole('table').getByText(viewerEmail)).not.toBeVisible();

    // 10. Desktop collapse, light/dark toggle, mobile layout overflow across routes, mobile drawer, and sign out
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await page.getByRole('button', { name: 'Expand sidebar' }).click();

    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await page.setViewportSize({ width: 375, height: 812 });
    const assertNoOverflow = async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    };
    await assertNoOverflow();

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Navigation menu' }).getByRole('button', { name: 'Resource Inventory', exact: true }).click();
    await assertNoOverflow();

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Navigation menu' })).not.toBeVisible();

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Sign in to CloudPilot', exact: true }),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('exercises Cloudflare onboarding, capability summary, partial sync banner, inventory filtering, and reconnect via mocked provider responses', async ({
    page,
  }) => {
    const cfSecret = 'cf_pw_mock_secret_token_never_persisted_98765';
    const rotatedSecret = 'cf_pw_rotated_secret_token_v2_987654';
    const cfAccountId = '023e105f4ecef8ad9ca31a8372d0c353';
    const nowIso = new Date().toISOString();

    let rotated = false;
    let connected = false;

    const mockScopes = [
      {
        scopeKey: 'account',
        displayName: 'Account Metadata',
        status: 'authorized',
        resourceCount: 1,
        lastCheckedAt: nowIso,
        lastSyncedAt: nowIso,
        stale: false,
      },
      {
        scopeKey: 'zones',
        displayName: 'Zones',
        status: 'authorized',
        resourceCount: 1,
        lastCheckedAt: nowIso,
        lastSyncedAt: nowIso,
        stale: false,
      },
      {
        scopeKey: 'dns_records',
        displayName: 'DNS Records',
        status: 'permission_denied',
        resourceCount: 0,
        lastCheckedAt: nowIso,
        lastSyncedAt: null,
        errorCode: 'PERMISSION_DENIED',
        errorMessage: 'Missing Zone:DNS:Read permission',
        stale: true,
      },
      {
        scopeKey: 'workers',
        displayName: 'Workers Scripts',
        status: 'authorized',
        resourceCount: 1,
        lastCheckedAt: nowIso,
        lastSyncedAt: nowIso,
        stale: false,
      },
    ];

    const cfAccountRecord = () => ({
      id: 'acc-cf-e2e',
      workspaceId: 'ws-cf-e2e',
      providerId: 'cloudflare',
      displayName: 'Cloudflare Production E2E',
      externalAccountId: cfAccountId,
      status: 'connected',
      hasSecretRef: true,
      capabilities: {
        resources: true,
        billing: false,
        metrics: false,
        regions: true,
        pagination: true,
        readOnlyVerified: true,
        mutationsSupported: false,
        supportedResourceKinds: ['dns_zone', 'serverless_function'],
      },
      metadata: { accountType: 'standard', readOnlyVerified: true },
      lastSyncedAt: nowIso,
      lastSyncStatus: 'succeeded',
      lastErrorCode: 'PARTIAL_SYNC',
      lastErrorMessage: 'Partial sync: unavailable/denied scopes (DNS Records)',
      isStale: false,
      resourceCount: 2,
      credentialVersion: rotated ? 2 : 1,
      hasPartialSync: true,
      scopeStatuses: mockScopes,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const mockResources = [
      {
        id: 'res-cf-zone-1',
        workspaceId: 'ws-cf-e2e',
        cloudAccountId: 'acc-cf-e2e',
        cloudAccountName: 'Cloudflare Production E2E',
        providerId: 'cloudflare',
        externalId: `cf:${cfAccountId}:zone:z1`,
        kind: 'dns_zone',
        providerResourceType: 'cloudflare.zone',
        parentExternalId: null,
        scopeKey: 'zones',
        name: 'cloudpilot.example',
        region: 'global',
        status: 'active',
        tags: { plan: 'Enterprise' },
        metadata: { zoneId: 'z1', paused: false },
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        deletedAt: null,
        isStale: false,
      },
      {
        id: 'res-cf-worker-1',
        workspaceId: 'ws-cf-e2e',
        cloudAccountId: 'acc-cf-e2e',
        cloudAccountName: 'Cloudflare Production E2E',
        providerId: 'cloudflare',
        externalId: `cf:${cfAccountId}:worker:edge-proxy`,
        kind: 'serverless_function',
        providerResourceType: 'cloudflare.worker',
        parentExternalId: null,
        scopeKey: 'workers',
        name: 'edge-proxy',
        region: 'global',
        status: 'active',
        tags: { usageModel: 'standard' },
        metadata: { scriptId: 'edge-proxy', handlers: ['fetch'] },
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        deletedAt: null,
        isStale: false,
      },
    ];

    await page.route('**/api/auth/get-session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 'usr-cf', name: 'CF Operator', email: 'cf@cloudpilot.test' },
          session: { id: 'sess-cf' },
        }),
      }),
    );

    await page.route('**/api/workspaces', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: 'ws-cf-e2e',
              name: 'Cloudflare Workspace',
              slug: 'cloudflare-ws',
              role: 'owner',
              createdAt: nowIso,
            },
          ],
        }),
      }),
    );

    await page.route('**/api/providers', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              providerId: 'mock',
              displayName: 'Mock Cloud',
              description: 'Simulator',
              integrationOrder: 1,
              enabled: true,
              secretsReady: true,
              capabilities: {
                resources: true,
                billing: false,
                metrics: false,
                regions: true,
                pagination: true,
                readOnlyVerified: true,
                mutationsSupported: false,
                supportedResourceKinds: ['compute_instance'],
              },
            },
            {
              providerId: 'cloudflare',
              displayName: 'Cloudflare',
              description: 'Cloudflare account, zones, DNS records, Workers, Pages, R2, D1, KV, tunnels and queues.',
              integrationOrder: 2,
              enabled: true,
              requiresSecureSecretStore: true,
              secretsReady: true,
              capabilities: {
                resources: true,
                billing: false,
                metrics: false,
                regions: true,
                pagination: true,
                readOnlyVerified: true,
                mutationsSupported: false,
                supportedResourceKinds: ['dns_zone', 'network', 'serverless_function', 'object_storage'],
              },
            },
          ],
        }),
      }),
    );

    await page.route('**/api/workspaces/ws-cf-e2e/cloud-accounts**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'POST' && url.pathname.endsWith('/cloud-accounts')) {
        connected = true;
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            account: cfAccountRecord(),
            syncRun: { id: 'run-cf-1', status: 'succeeded' },
          }),
        });
      }
      if (req.method() === 'POST' && url.pathname.endsWith('/reconnect')) {
        rotated = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            account: cfAccountRecord(),
            syncRun: { id: 'run-cf-2', status: 'succeeded' },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: connected ? [cfAccountRecord()] : [],
          nextCursor: null,
          totalCount: connected ? 1 : 0,
        }),
      });
    });

    await page.route('**/api/workspaces/ws-cf-e2e/inventory-summary', (route) => route.fulfill({
      json: { items: mockResources.map((r) => ({
        cloudAccountId: r.cloudAccountId, resourceType: r.providerResourceType, count: 1,
      })) },
    }));

    await page.route('**/api/workspaces/ws-cf-e2e/resources**', (route) => {
      const url = new URL(route.request().url());
      const typeFilter = url.searchParams.get('providerResourceType');
      const items = connected
        ? typeFilter
          ? mockResources.filter((r) => r.providerResourceType === typeFilter)
          : mockResources
        : [];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, nextCursor: null, totalCount: items.length }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Cloud Accounts', exact: true }).click();
    await page.getByRole('button', { name: 'Connect cloud account', exact: true }).first().click();

    await page.getByLabel('Cloud provider').selectOption('cloudflare');
    await expect(page.getByText('Required read-only Cloudflare permissions')).toBeVisible();
    await page.getByLabel('Display name').fill('Cloudflare Production E2E');
    await page.getByLabel('Cloudflare Account ID').fill(cfAccountId);
    await page.getByLabel('API Token Type').selectOption('user');
    if (process.env.CLOUDPILOT_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.CLOUDPILOT_SCREENSHOT_DIR}/cloudflare-connect.png`,
        animations: 'disabled',
      });
    }
    await page.getByLabel('Scoped Cloudflare API Token').fill(cfSecret);
    await page.getByRole('button', { name: 'Review connection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Connect account', exact: true }).click();

    await expect(page.getByText('Connected "Cloudflare Production E2E"')).toBeVisible();
    await expect(page.getByText('DNS Records: permission_denied')).toBeVisible();

    // Ensure secret token is never retained in browser storage or DOM
    const storageDump = await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    );
    expect(storageDump).not.toContain(cfSecret);
    expect(await page.locator('body').innerText()).not.toContain(cfSecret);

    // Open Account Resource Overview modal and drill down to Inventory
    await page.getByRole('button', { name: '2 resources' }).click();
    await expect(page.getByText('Service Capabilities & Permissions')).toBeVisible();
    await expect(page.getByText('cloudflare.zone: 1')).toBeVisible();
    await page.getByRole('button', { name: 'Filter in Inventory' }).click();

    await expect(page.getByText(/partially unavailable or permission-denied service scopes/i)).toBeVisible();
    await expect(page.getByText('cloudpilot.example').first()).toBeVisible();
    if (process.env.CLOUDPILOT_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.CLOUDPILOT_SCREENSHOT_DIR}/cloudflare-inventory.png`,
        animations: 'disabled',
        fullPage: true,
      });
    }
    await page.getByLabel('Resource Type').selectOption('cloudflare.zone');
    await expect(page.getByText('cloudpilot.example').first()).toBeVisible();
    await expect(page.getByText('edge-proxy')).not.toBeVisible();

    // Return and rotate token via Reconnect
    await page.getByRole('button', { name: 'Cloud Accounts', exact: true }).click();
    if (process.env.CLOUDPILOT_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.CLOUDPILOT_SCREENSHOT_DIR}/cloudflare-accounts.png`,
        animations: 'disabled',
        fullPage: true,
      });
    }
    await page.getByRole('button', { name: 'Reconnect', exact: true }).first().click();
    await page.getByLabel('Replacement API token').fill(rotatedSecret);
    await page.getByRole('dialog').getByRole('button', { name: 'Save & sync', exact: true }).click();
    await expect(page.getByText(/Updated credentials in OpenBao/i)).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain(rotatedSecret);
  });
});
