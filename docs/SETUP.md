# CloudPilot setup

## Install and configure

Use Node.js 22 or newer, pnpm 10.0.0 from the root package manifest and Docker Compose. The local hardened scripts also require the Docker Compose plugin and OpenSSL in PATH or Git for Windows. Run commands in the repository root. Keep the existing pnpm lockfile.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
pnpm install --frozen-lockfile
pnpm build
```

Review `.env` locally. Keep secrets out of version control. The local template points PostgreSQL at `127.0.0.1:5433`, Redis at `127.0.0.1:6379` and the test OpenBao service at `127.0.0.1:8200`. Change the sample passwords and generate a random `BETTER_AUTH_SECRET` of at least 32 characters for any shared installation.

Choose one configuration below. The API and worker must use the same PostgreSQL database, Redis queue and OpenBao instance. Use a separate database and queue for test data. Changing vaults leaves previously saved credential references pointing at a different store.

## Mock Cloud development

```powershell
docker compose up -d
docker compose ps
```

Wait for the services to become healthy. For a new disposable database, apply all six migrations through `0005_security_foundation.sql`. Check that `DATABASE_URL` and any `DIRECT_DATABASE_URL` target the intended database first. The migration tool prefers the direct URL. Review the migration journal and back up any existing target before upgrading. For this hosted installation, review the [migration incident](testing/PHASE_6_REPORT.md#hosted-migration-incident) first.

```powershell
pnpm db:migrate
pnpm dev
```

[Open the console](http://127.0.0.1:5173). Registration creates a user. Create a workspace, then choose **Cloud Accounts → Connect cloud account → Mock Cloud**. Enter a name and a dummy token of at least eight characters, choose a scenario, review and connect. Never enter a real token in this mode. The test vault is ephemeral. Reconnect mock accounts after it loses its data.

## Cloudflare with hardened OpenBao

Use an isolated database and queue or your intended hardened installation. Start only the dependencies you need locally. For a new local database, run the migration step above once.

```powershell
docker compose up -d postgres redis
```

For a **new** persistent store, follow the [bootstrap and key custody instructions](security/OPENBAO_HARDENING.md), then run the following command once.

```powershell
node infra/openbao/scripts/bootstrap.mjs
```

For an **existing** store, verify the original Raft volume, configuration and certificate mounts first. Start the existing service with its original project name. After a restart use `node infra/openbao/scripts/unseal.mjs`. Never initialize a replacement over missing data. The [recovery guide](security/OPENBAO_HARDENING.md) describes how to check a missing mount.

Start both services from one PowerShell session. This flag is a shell variable passed through Turbo. The API loads `infra/openbao/secrets/api.env` and the worker loads `infra/openbao/secrets/worker.env` before root defaults. Start with a clean shell so inherited `OPENBAO_*` settings cannot override the role files.

```powershell
$env:CLOUDPILOT_USE_APPROLE = 'true'
pnpm dev
```

For deployments, inject each service's own `OPENBAO_ADDR`, `OPENBAO_SECURITY_MODE=hardened`, absolute `OPENBAO_CACERT` path, `OPENBAO_ROLE_ID` and `OPENBAO_SECRET_ID` directly into its process. Leave the flag unset in this configuration. Do not share runtime role files or supply an operator token to either service. To switch back to local mock mode, stop the development processes and unset the flag in the shell.

In another PowerShell session check the API.

```powershell
(Invoke-RestMethod http://127.0.0.1:3001/health).dependencies
```

Expect `postgres`, `redisQueue` and `secrets` to report `ok`. For Cloudflare also check `secretsMode=hardened`, `secretsTls=True` and the provider's readiness in **Cloud Accounts**. Follow the [account and token instructions](providers/CLOUDFLARE.md). The first sync starts automatically.

## Mock management

Use separate local PostgreSQL and Redis instances for the simulator. Run the following from the repository root after verifying that both database URLs point to the intended **disposable local database**. Ensure `.env` exists and dependencies are installed as described above.

```powershell
docker compose up -d postgres redis
pnpm build
pnpm db:migrate
```

For a fresh isolated installation only, use `node infra/openbao/scripts/bootstrap.mjs` to create the three local roles. On an existing installation, follow [the role upgrade and mount guidance](security/OPENBAO_HARDENING.md). An older two-role configuration lacks management access. Do not bootstrap over missing storage.

In the first PowerShell session start the console, API and inventory worker.

```powershell
$env:CLOUDPILOT_USE_APPROLE = 'true'
pnpm dev
```

In a second clean PowerShell session run the dedicated operations worker.

```powershell
$env:CLOUDPILOT_USE_APPROLE = 'true'
pnpm operations
```

The second process uses `operations.env`. For an installed build with isolated process credentials, run `node apps/worker/dist/operations.js` with the operations role and the same database and Redis connection. The inventory process remains independent. Keep these secrets out of Vite configuration.

1. Sign in to a test workspace. Create a **Mock Cloud** sandbox account with a dummy inventory token and wait for a successful sync.
2. Under **Management access**, choose **Enable access**. The simulator issues a separate one-hour credential. It needs no real cloud permissions.
3. Open **Compute → Inspect → Stop server** on an active server. Preview and confirm the simulation. A single owner must have signed in within five minutes and must confirm again in **Approval requests**. For multiple members, use a different owner or admin.
4. Review the events in **Operations history**. Inspect the stopped instance to simulate a start. The interrupted scenario lets you test reconciliation. [Operations guide](RESOURCE_ACTIONS.md)

## FinOps simulator

Use a disposable test configuration. Inspect `DATABASE_URL` and `DIRECT_DATABASE_URL` privately before migrating. Both must point at the intended local test database. The migrator prefers the direct URL. Do not use a hosted configuration for browser tests.

```powershell
pnpm install --frozen-lockfile
docker compose up -d
pnpm build
pnpm db:migrate
pnpm dev
```

In a second terminal at the repository root run `pnpm billing`. Use the same PostgreSQL and Redis configuration. Billing uses no inventory or operation credentials. The dedicated operations worker and hardened roles are required only for the separate management flow.

1. Sign in as owner or admin. Optionally connect one or more Mock Cloud inventory accounts.
2. Open **FinOps → Billing Accounts**. Use a unique synthetic payer ID, select its source currency, choose a refresh interval of 12–24 hours and select any associated mock accounts. Each connection can belong to one payer.
3. Check the run history for success. Use **Sync now** to request another import. A queued run needs the separate billing worker. Stale and incomplete imports retain the last published charges.
4. Open **FinOps overview** and **Cost Explorer**. For another reporting currency supply dated rates under **Billing Accounts**. Open **Budgets** to record advisory thresholds and see shared in-app alerts.

See [billing permissions and capabilities](finops/PROVIDER_CAPABILITIES.md). For existing installations, review the [rollout and rollback notes](testing/PHASE_4_REPORT.md#rollback) before applying migrations.

## Monitoring

Use a **fresh disposable checkout or an approved installation**. Check both `DATABASE_URL` and `DIRECT_DATABASE_URL` privately. The direct URL takes precedence for migrations, while the applications use the regular URL. Do not run a migrator against an unapproved hosted target. Read [migration readiness](testing/PHASE_4_1_READINESS.md) and confirm a protected backup before any upgrade. The script applies every pending migration, including 0002 and 0003 on older installations.

For a new local environment, use the example configuration with PostgreSQL on 5433, Redis on 6379 and development OpenBao for mock accounts. Leave existing local environments and keys intact. On the verified empty target, start the core stack, build and apply migrations. Confirm `0004_observability_foundation.sql` is included.

```powershell
docker compose up -d
pnpm build
pnpm db:migrate
```

Set the following in the local root `.env` for the API and workers. Leave the origins empty unless a deployment operator has authorized specific endpoints.

```dotenv
MONITORING_ENABLED=true
MONITORING_RETENTION_DAYS=7
MONITORING_UPTIME_ORIGINS={}
PROMETHEUS_RETENTION=24h
```

1. Run `pnpm dev` and `pnpm monitoring` in separate shells. The API and monitoring worker must share the database and Redis instance. The flag enables service snapshots and the independent API watcher for worker failure and queue rules. Starting the worker explicitly enables collection.
2. As owner or admin, sync a Mock Cloud connection in **Cloud Accounts**. In **Resource Monitoring** select a compute instance, choose the normal scenario and start monitoring. Confirm a simulated sample in **Monitoring Overview** and view history in **Infrastructure Metrics**. Queued work needs the separate monitoring process.
3. In **Alert Rules** select High CPU, 90% and one consecutive check. Switch to high in **Monitoring Settings**. Verify a firing notice in **Alerts**. Return to normal for a recovery notice. Configuration changes trigger another run after the minimum five-second gap. **Collect now** is also available to operators.
4. Follow [approved uptime setup](monitoring/UPTIME.md) for endpoint checks. The [private Prometheus profile](monitoring/PROMETHEUS.md) is optional. To stop collection, pause targets, then stop the monitoring process. See [rollback](testing/PHASE_5_REPORT.md#rollback).

## Security assessments

The [hosted migration incident](testing/PHASE_6_REPORT.md#hosted-migration-incident) changed the hosted database through migration 0004. Stop and review that record before any deployment. The commands below are **only for a separate fresh local checkout with disposable core services**, a local example configuration and no existing data. Verify the PostgreSQL instance on 5433 and Redis on 6379 are the intended development services. Never point the browser suite at your regular console.

```powershell
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath .env) { throw 'Use a fresh local checkout and verify the local service ports first' }
Copy-Item -LiteralPath .env.example -Destination .env
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
docker compose up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'Core services unavailable' }
$env:DATABASE_URL = 'postgresql://cloudpilot:cloudpilot_dev_password@127.0.0.1:5433/cloudpilot'
$env:DIRECT_DATABASE_URL = $env:DATABASE_URL
pnpm build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
pnpm db:migrate
if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
pnpm dev
```

The migrator prefers `DIRECT_DATABASE_URL`. A remote connection must match an explicit command-line `--confirm-target=host:port/database`. An environment file alone cannot authorize a remote migration. Marked browser test stacks reject remote migration targets. Only simple connection options are accepted. Verify the target and obtain deployment approval independently.

Start the security worker in a separate shell at the checkout root. For the local defaults above use these values.

```powershell
$env:SECURITY_DATABASE_URL = 'postgresql://cloudpilot:cloudpilot_dev_password@127.0.0.1:5433/cloudpilot'
$env:REDIS_HOST = '127.0.0.1'
$env:REDIS_PORT = '6379'
pnpm security
```

The development API and inventory worker read the local `.env` under Turbo. Confirm its database and cache settings match the security worker. The security worker accepts `SECURITY_DATABASE_URL` or an explicitly inherited `DATABASE_URL`. It skips dotenv and rejects inherited OpenBao credentials. Supply a restricted role and a clean process environment outside disposable development. No new service container or monitoring profile is required.

1. Sign in, create a workspace and connect Mock Cloud with a synthetic token. Wait for a successful, complete inventory sync with six resources. A failed or partial sync must be corrected and retried before assessment.
2. Under **Security Overview** choose the mixed fixture and select **Run assessment**. Check the simulation label, timestamps, coverage and notifications.
3. Open **Security Findings**, filter by severity and expand a finding. Acknowledge it, request a time-limited exception or review remediation. A different owner or admin must decide any exception.
4. In **Security Policies**, set **Scheduled fixture** and an interval of 1–168 hours. Manual runs keep the saved fixture and next scheduled time. Zero disables scheduling. Run a new assessment after changing policy. Allow five seconds between new requests. The compliant fixture can demonstrate resolution. Returning to mixed demonstrates recurrence.
5. In **Security Assessment History** choose **View controls** on a finished run. Compare its coverage with a later assessment. A failed collection can have no recorded evidence. If the overview is stale, verify inventory and policy, complete a successful sync and reassess.
6. **Credential Security** shows metadata only. **Compliance Controls** reports technical evidence for a custom framework. See [scope](security/PROVIDER_CAPABILITIES.md) and [rollback](testing/PHASE_6_REPORT.md#rollback).

For optional offline analysis, put an authorized vulnerability-only Trivy JSON report from this checkout, its dependencies or an approved image at `build/security/trivy.json` and run `pnpm security:report` after build. The file must be local, no larger than 2 MiB. The helper prints validated advisory fields. It never launches a scanner or modifies dependencies.

## Operation and troubleshooting

- Open [the Vite console](http://127.0.0.1:5173) and stay on one host while signing in. In development, the API accepts `localhost` and `127.0.0.1` on the same configured loopback port. For an invalid origin, check `WEB_ORIGIN`, `BETTER_AUTH_URL` and `VITE_API_URL`, then restart the services.
- If the worker cannot query `cloud_accounts`, check database reachability, schema access and the migration journal in the target database. A query error alone does not prove a missing table. Avoid schema resets.
- Set `SYNC_INTERVAL_MINUTES` in the root `.env` for periodic discovery. The default is 15 minutes. Set it to 0 to disable periodic discovery while retaining queue recovery. `WORKER_CONCURRENCY` defaults to 4. `SYNC_STALE_AFTER_MINUTES` controls API warnings and defaults to 15.
- **Sync Runs** shows account history. Check the affected service's permissions under **Cloud Accounts** for a partial result. Reconnect after token expiry and use **Sync** for a manual refresh.

## Tests

```powershell
pnpm exec turbo run lint check-types build test --concurrency=1 --force
pnpm --filter @cloudpilot/web exec playwright install chromium
```

The API and worker suites each start embedded PostgreSQL databases. Their pnpm scripts cap Vitest at two workers. Run one Turbo task at a time on a 12 GB machine, then run the browser tests separately.

All browser tests require a disposable stack. Verify database, cache, vault and ports before startup. Generate a fresh `$env:CLOUDPILOT_E2E_ID = [guid]::NewGuid().ToString()` and pass that value to both the disposable API and Playwright. Never set it on the regular development API. The preflight verifies the marker through the web proxy before creating records. The suite registers users and creates workspaces, credentials and inventory. It uses Mock Cloud and intercepted Cloudflare responses. No live cloud credentials are needed. Set `PLAYWRIGHT_BASE_URL` to the test console if its port differs from 5173. Set `CLOUDPILOT_SCREENSHOT_DIR` to an absolute directory to capture evidence.

```powershell
pnpm --filter @cloudpilot/web test:e2e
```

To include the management flow, set `$env:TEST_MANAGEMENT = 'true'` in the test shell only when all three roles and both workers are running against disposable services. Use `PHASE3_EVIDENCE` for an optional absolute screenshot path. Run `pnpm --filter @cloudpilot/web test:e2e --workers=1`.

For FinOps tests use the same marker, start `pnpm billing` and set `$env:TEST_FINOPS = 'true'`. Optionally set `PHASE4_EVIDENCE` to an absolute screenshot directory.

For the monitoring test set `$env:TEST_MONITORING = 'true'` on the disposable API, monitoring worker and Playwright, with the same test identifier. Start `pnpm monitoring` and use `pnpm --filter @cloudpilot/web test:e2e --workers=1`. The flag selects a reserved simulated HTTP origin. Optionally set `PHASE5_EVIDENCE` to an absolute screenshot directory. Remove test-only variables when leaving the disposable shell.

To include security, start `pnpm security` on the same disposable PostgreSQL and Redis, and set `$env:TEST_SECURITY = 'true'` in the guarded Playwright shell. Optionally set `PHASE6_EVIDENCE` to an absolute directory. Existing test flags and the matching `CLOUDPILOT_E2E_ID` are still required for the full suite.

The [CI workflow](../.github/workflows/ci.yml) shows the test services and commands for a clean runner. The OpenBao verification script restarts the hardened service. Run it only in an isolated environment or an authorized maintenance window.
