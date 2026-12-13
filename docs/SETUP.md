# CloudPilot setup

## Install and configure

Use Node.js 22 or newer, pnpm 10.0.0 from the root package manifest and Docker Compose. The local hardened scripts also require the `docker-compose` executable and OpenSSL in PATH or Git for Windows. Run commands in the repository root. Keep the existing pnpm lockfile.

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

Wait for the services to become healthy. For a new database, apply the two existing migrations. Check that `DATABASE_URL` and any `DIRECT_DATABASE_URL` target the intended database first. The migration tool prefers the direct URL. An existing up-to-date database needs no schema change for this milestone.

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

## Operation and troubleshooting

- Open [the Vite console](http://127.0.0.1:5173) and stay on one host while signing in. In development, the API accepts `localhost` and `127.0.0.1` on the same configured loopback port. For an invalid origin, check `WEB_ORIGIN`, `BETTER_AUTH_URL` and `VITE_API_URL`, then restart the services.
- If the worker cannot query `cloud_accounts`, check database reachability, schema access and the migration journal in the target database. A query error alone does not prove a missing table. Avoid schema resets.
- Set `SYNC_INTERVAL_MINUTES` in the root `.env` for periodic discovery. The default is 15 minutes. Set it to 0 to disable periodic discovery while retaining queue recovery. `WORKER_CONCURRENCY` defaults to 4. `SYNC_STALE_AFTER_MINUTES` controls API warnings and defaults to 15.
- **Sync Runs** shows account history. Check the affected service's permissions under **Cloud Accounts** for a partial result. Reconnect after token expiry and use **Sync** for a manual refresh.

## Tests

```powershell
pnpm exec turbo run lint check-types build test --concurrency=2 --force
pnpm --filter @cloudpilot/web exec playwright install chromium
```

Run the following against a running disposable stack only. The suite registers users and creates workspaces, credentials and inventory. It uses Mock Cloud and intercepted Cloudflare responses. No live cloud credentials are needed. Set `PLAYWRIGHT_BASE_URL` to the test console if its port differs from 5173. Set `CLOUDPILOT_SCREENSHOT_DIR` to an absolute directory to capture evidence.

```powershell
pnpm --filter @cloudpilot/web test:e2e
```

The [CI workflow](../.github/workflows/ci.yml) shows the test services and commands for a clean runner. The OpenBao verification script restarts the hardened service. Run it only in an isolated environment or an authorized maintenance window.
