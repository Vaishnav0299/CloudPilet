# CloudPilot Phase 2.0–2.2 verification report

**Ready for review with local verification complete.** The Cloudflare adapter and console were tested with fixtures. No live Cloudflare credentials, provider account or infrastructure were used. The original hardened OpenBao container has a stale bind mount. The secure tests used separate, disposable storage.

## What changed

- Retained pnpm 10.0.0, Node.js, the pnpm workspace and lockfile, Turborepo and Vitest. No dependency version changes or new packages. Development startup now builds workspace dependencies first. CI keeps services on loopback and checks the proxy and API before browser tests.
- Hardened OpenBao bootstrap and runtime checks. The API and worker enforce distinct policies, validate workspace credential paths and reject insecure storage for Cloudflare. New KV mounts retain one version. The Compose configuration keeps the CA signing key outside the container.
- Added claim and credential checks to prevent stale writes. The scheduler recovers missed publication and interrupted jobs. Rotation supersedes earlier work. Validation preserves counts, timestamps and stale state until a complete sync updates them.
- Extended read-only Cloudflare discovery with D1, KV, cloudflared tunnels and queues alongside account identity, zones, DNS, Workers, Pages and R2. A failed service retains prior inventory. A partial run identifies the affected scopes.
- Extended the existing console with Overview, Infrastructure and Settings, account onboarding and inspection, resource search, filters, sorting, detailed status and supported provider links. Overview uses persisted counts from the entire workspace. On-demand screen loading reduced the main production JavaScript chunk from 539.85 to 436.38 kB.

See [architecture](../ARCHITECTURE.md), [console behavior](../DESIGN.md) and the [implementation checklist](../IMPLEMENTATION_PLAN.md).

## Accounts and resources

A workspace contains one or more cloud accounts. Each connection represents one external provider account. Each discovered resource belongs to one connection. Use **Cloud Accounts → Connect cloud account** to select a provider, review and connect. Check the first run under **Sync Runs**, then open **Resource Inventory**. Select a resource to inspect its metadata. Use **Sync** to discover changes made at the provider. There are no cloud resource mutation controls.

## API and storage

Existing Better Auth sessions and workspace roles protect the workspace routes. Paths below are relative to `/api/workspaces/:workspaceId`, except for the first two rows.

| Method and path | Behavior |
| --- | --- |
| `GET /health` | Database, Redis, vault mode and TLS health |
| `GET /api/providers` | Adapter availability and secret-store readiness |
| `GET /cloud-accounts` | Account health, capability summaries and inventory counts |
| `POST /cloud-accounts` | Validate, store credential and enqueue initial sync |
| `POST /cloud-accounts/:accountId/validate` | Recheck identity and service access |
| `POST /cloud-accounts/:accountId/reconnect` | Rotate the credential for the same account and schedule discovery |
| `POST /cloud-accounts/:accountId/sync` | Queue a manual run with deduplication |
| `DELETE /cloud-accounts/:accountId` | Remove local connection, inventory and stored credential |
| `GET /inventory-summary` | New aggregate by account, provider, category, type, region and status |
| `GET /resources` | Paginated inventory with search, provider, account, kind, type, region, status, tag and sort parameters |
| `GET /sync-runs` and `GET /audit-logs` | History and access-controlled audits |

No new migrations were required. The existing `0000` and `0001` migrations already cover resource identity, scope results, relationships and credential versions. Tests used PGlite and disposable PostgreSQL 17. This milestone did not change existing database records or Docker volumes.

## Cloudflare access

Use a scoped user-owned or account-owned API token for the selected account. Account Settings Read is required. For the desired services grant Zone Read, DNS Read, Workers Metadata Read-Only, Pages Metadata Read, Workers R2 Storage Metadata Read, D1 Metadata Read, Workers KV Storage Metadata Read, Cloudflare Tunnel Read and Queues Metadata Read. Restrict DNS visibility to intended zones. Validate grants when issuing the token. Verification checks token validity and identity, and cannot establish that extra write permissions are absent.

The [provider guide](../providers/CLOUDFLARE.md#service-matrix) links the official API v4 references used to check endpoints, response fields, pagination and permissions. The adapter uses GET only, rejects redirects, validates identities and keeps allowlisted metadata. No source, environment secret, bucket object, database row, queue message or KV value endpoints are called.

## Test results

Local verification ran on Windows with Node.js 24.12.0, pnpm 10.0.0, Turbo 2.11.14 and Vitest 3.2.7. The final uncached regression command completed **36 of 36 tasks** in **2m 23.478s**. All nine packages passed lint, type checking, build and tests. The GitHub-hosted workflow has not been executed here.

```powershell
pnpm exec turbo run lint check-types build test --concurrency=2 --force --output-logs=errors-only
```

| Vitest workspace | Passed | Coverage |
| --- | ---: | --- |
| shared | 4 | Schemas, role checks and redaction |
| db | 1 | Test schema and database behavior |
| provider-core | 3 | Registry, retry and reconciliation |
| providers-mock | 4 | Mock provider contract and scenarios |
| providers-cloudflare | 11 | Both token types, expiry, normalization, scope failures, pagination, identity, 429, retries, timeouts, credential leakage and concurrency |
| secrets | 7 | References, store isolation, TLS, AppRole, role mismatch and root rejection |
| api | 3 | Local origin alias, RBAC, cross-tenant denial, idempotency, onboarding, filtering, rotation and disconnect |
| worker | 5 | Reconciliation, duplicates, failed publication, interrupted jobs, workspace isolation, partial results and rotation races |
| web | 3 | Console unit tests |
| **Total** | **41** | **0 failed** |

**Browser verification** ran the same two tests twice against isolated local services. Both passed with development OpenBao in 24.6 seconds. Both passed with separate API and worker AppRoles over TLS in 26.7 seconds. Health reported PostgreSQL, Redis and secrets available, hardened mode and TLS enabled in the second run. The Mock Cloud scenario used real local API, worker, queue and database processes. It observed six new resources, six unchanged on repeat, a deliberate expired credential and successful recovery. It also covered account and workspace switching, role restrictions, inventory filters, inspection, theme and mobile navigation. The Cloudflare scenario intercepted application responses to exercise onboarding, partial access, account inspection, filtering and reconnect. Adapter tests separately simulated Cloudflare HTTP responses.

**OpenBao verification** used isolated Raft directories and loopback listeners. A fresh bootstrap succeeded after adding a retry for newly mounted KV configuration. The hardening script verified TLS, separate roles, root rejection, worker write and delete denials (403), invalid-token denial, sealed restart, unseal and secret persistence, replacement and purge (404). A separate isolated snapshot produced 28,288 bytes. No snapshot was restored. The tests inspected secret handling in responses, logs, account records and queue payloads using synthetic values.

## Browser evidence

| Capture | Evidence |
| --- | --- |
| [Overview](screenshots/overview.png) | Mock Cloud, one account and six synchronized resources |
| [Cloudflare connection](screenshots/cloudflare-connect.png) | Fixture account, empty token field and permission guidance |
| [Cloudflare accounts](screenshots/cloudflare-accounts.png) | Fixture account health and service access |
| [Cloudflare inventory](screenshots/cloudflare-inventory.png) | Fixture resource inspection and filtering |

## Files changed

| Area | Paths |
| --- | --- |
| Project | `.github/workflows/ci.yml`, `turbo.json`, `docker-compose.secure.yml`, `README.md` |
| API | `apps/api/src/` → `api.test.ts`, `app.ts`, `index.ts`, `queue.ts`, `routes/cloud-accounts.ts`, `routes/inventory.ts` |
| Worker | `apps/worker/src/` → `index.ts`, `processor.ts`, `scheduler.ts`, `worker.test.ts` |
| Console | `apps/web/e2e/console.spec.ts`, `apps/web/src/App.tsx`, `apps/web/src/lib/api.ts` |
| Components | `apps/web/src/components/` → `CloudAccountsView.tsx`, `ConsoleShell.tsx`, `OperationsViews.tsx`, `ResourcesView.tsx`, `StateViews.tsx`, `ui/dialog.tsx` and new `WorkspaceViews.tsx` |
| Provider core | `packages/provider-core/src/` → `provider-core.test.ts`, `registry.ts`, `retry.ts` |
| Cloudflare | `packages/providers-cloudflare/src/` → `adapter.ts`, `client.ts`, `schemas.ts`, `providers-cloudflare.test.ts` |
| Security | `infra/openbao/scripts/` → `bootstrap.mjs`, `verify-hardening.mjs`. `packages/secrets/src/` → `openbao.ts`, `ref.ts`, `secrets.test.ts` |
| Shared | `packages/shared/src/` → `redact.ts`, `schemas.ts` |
| Documentation | `docs/` → `ARCHITECTURE.md`, `DESIGN.md`, `IMPLEMENTATION_PLAN.md`, `SETUP.md`, `providers/CLOUDFLARE.md`, `security/OPENBAO_HARDENING.md`, `testing/PHASE_2_REPORT.md` and four new PNGs under `testing/screenshots/` |

The local, ignored API and worker role files also received corrected CA paths after the checkout moved. No role credential values changed.

## Run locally

Use the [setup instructions](../SETUP.md) for environment selection. For a new local Mock Cloud installation only, run the following from the checkout.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
pnpm install --frozen-lockfile
docker compose up -d
pnpm build
pnpm db:migrate
pnpm dev
```

Check both database URLs before migrating and skip that command on a current database. Browse to [the console](http://127.0.0.1:5173). For a configured and unsealed secure deployment, set `$env:CLOUDPILOT_USE_APPROLE = 'true'` in a clean PowerShell session before `pnpm dev`. Run `pnpm --filter @cloudpilot/web test:e2e` only against a disposable test stack.

## Outstanding work and limitations

- The existing secure container references the checkout's previous directory. The configuration is present in the current checkout. A Compose dry run showed that the container needs recreation with the original Raft volume. Only the local CA paths were repaired. Follow [recovery after a checkout move](../security/OPENBAO_HARDENING.md#recover-after-a-checkout-move) before using this installation with real credentials.
- Live Cloudflare token grants, provider response variations and authenticated dashboard links remain unverified. R2 discovery uses the default jurisdiction. Tunnels cover cloudflared. A valid token with narrower zone visibility may return a successful shorter list. Keep visibility consistent when rotating. Rate pacing is per client, so shared quotas can still be exhausted.
- OpenBao and PostgreSQL cannot commit atomically together. Check the credential reference and reconnect after a process interruption during rotation or disconnect.
- The remaining provider adapters, infrastructure mutations, billing and utilization metrics are outside this milestone. The next milestone after review is **2.3, Supabase Management API**. Planned providers remain disabled.
