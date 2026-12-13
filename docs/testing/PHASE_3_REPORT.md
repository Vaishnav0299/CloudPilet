# Phase 3 implementation and verification report

14 December 2026 · Immediate milestone · Mock Cloud only

The management foundation passed local regression, security and browser checks against isolated services. Existing installations still need the schema and OpenBao upgrade. No live cloud operation was performed. The configured Supabase database and existing vault were excluded from the migration and role tests.

## Scope and architecture

The [baseline audit and checklist](../PHASE_3_CHECKLIST.md) covers the existing inventory system, authentication, providers, workers, roles and rollback checkpoint. Phase 2 remains incomplete across providers.

- **Implemented and mock-tested** — compute start, stop, restart and resize, simulated compute and database snapshots, and a simulated IPv4 DNS A record update. The console includes resource inspection, previews, confirmation, management access, protections, policies, approval requests, operation history and progress polling.
- **Adapter tests only** — mock create and delete. The API and UI block provisioning and destructive actions.
- **Inventory only** — Cloudflare uses read-only scopes. Browser coverage used intercepted responses. No live Cloudflare validation or write was performed.
- **Unimplemented** — Cloudflare DNS writes, AWS and DigitalOcean compute management and every other live provider mutation. No cloud management permissions are needed for this milestone. See the [capability matrix](../RESOURCE_ACTIONS.md#capability-matrix).

The provider registry exposes typed action descriptors. The API validates a proposed change, captures the resource state and binds the request and approval to a fingerprint. PostgreSQL persists operation state, decision history, locks, snapshots and an outbox. The new independent BullMQ process consumes `resource-operations`. It rechecks the actor, policy, approvals and grant before dispatch and verifies the simulated receipt before replacing inventory state. Ambiguous results retain the lock for read-only reconciliation. The existing inventory worker continues to consume `cloud-sync`.

The [workspace API reference](../RESOURCE_ACTIONS.md#workspace-api) lists every route under `/api/workspaces/:workspaceId/management`. [Roles and grants](../RESOURCE_ACTIONS.md#roles-and-grants) lists each user permission. Mock management requires an independently issued one-hour `mock:operate` credential. The existing `inventory:read` credential stays read-only. The [three service policies](../security/OPENBAO_HARDENING.md#runtime-access) keep inventory reads separate from management reads.

## Database migration

[0002_operation_foundation.sql](../../packages/db/drizzle/0002_operation_foundation.sql) adds workspace-scoped keys and eleven tables.

| Purpose | Tables |
| --- | --- |
| Access and controls | `account_credential_refs`, `operation_policies`, `resource_protections`, `resource_dependencies` |
| Decisions and execution | `resource_operations`, `operation_approvals`, `operation_events`, `operation_attempts` |
| Delivery and recovery | `operation_outbox`, `resource_locks`, `resource_snapshots` |

Generated with `pnpm --filter @cloudpilot/db exec drizzle-kit generate --name operation_foundation`. The unique indexes precede the foreign keys that depend on them. Migrations 0000 and 0001 are unchanged. In disposable PostgreSQL 17, `node packages/db/dist/migrate.js` upgraded the two-entry journal to three entries. A repeat run left three entries. A fresh installation also reached three. No migration was applied to an existing user database during this milestone.

## Verification

| Check | Result |
| --- | --- |
| Baseline and final `pnpm.cmd exec turbo run lint check-types build test --concurrency=2 --force --output-logs=errors-only` | 36 of 36 tasks passed uncached on both runs. Baseline 2m 51.973s. Final 1m 12.72s. |
| Final Vitest totals within Turbo | 73 passed. Shared 4, database 1, secrets 7, provider core 3, mock 16, Cloudflare 11, API 6, worker 22 and web 3. |
| `pnpm --filter @cloudpilot/api exec vitest run src/management.test.ts` | 3 passed. |
| `pnpm --filter @cloudpilot/worker exec vitest run src/operation-processor.test.ts` | 15 passed during development. The final workspace run includes two additional operation cases, for 17 plus 5 inventory tests. |
| `node infra/openbao/scripts/bootstrap.mjs` then `node infra/openbao/scripts/verify-hardening.mjs` | Passed against a separate OpenBao 2.1 TLS installation on port 18204 with its own test data, configuration and keys. |
| `node node_modules/@playwright/test/cli.js test --workers=1 --reporter=line` from `apps/web` | Baseline 2 passed in 49.8s. Final 3 passed in 41.1s with `TEST_MANAGEMENT=true`. |
| `SELECT status, count(*) FROM resource_operations GROUP BY status` | The isolated database contained two succeeded mock operations after verification. |

The focused test counts overlap the full suite. The local harness launched the built API and workers, Vite, PostgreSQL 17, Redis 7 and TLS OpenBao with disposable configuration. The GitHub Actions workflow now starts the operations worker and runs the management flow. The hosted workflow has not been run here.

### Security checks

- Tested tenant boundaries, viewer restrictions, owner session freshness, self-approval rules, expired approvals, changed fingerprints and stale policy decisions. Production protections, dependencies, malformed parameters, unavailable actions and destructive-operation restrictions were exercised.
- Checked grant identity, scope, version, expiry, rotation and revocation. The isolated vault rejected root as a runtime identity. The API could issue, replace and purge management credentials without reading them. Each worker could read only its designated credential type. Unauthorized requests returned 403 and purged values returned 404. Restart, seal, unseal and persistence checks passed.
- Verified ID-only queue payloads, redaction, duplicate delivery, competing claims, publication failure, exhausted delivery, stale state, interrupted execution, timeouts and read-back verification. The browser checked that the test inventory token was absent from local and session storage.

## Browser evidence

The existing onboarding and inventory flow covered workspace isolation, roles, synchronization, dark mode and mobile layout. The Cloudflare flow used a fixture. The [management test](../../apps/web/e2e/management.spec.ts) used local authentication and the real API, database, queue, vault and worker processes with a simulated account.

1. Synced six resources, enabled a separate mock grant, inspected the server and checked that submitting a stop required confirmation. [Preview screenshot](screenshots/operation-preview.png)
2. Reviewed the exact stop proposal as a recently authenticated sole owner, approved it and observed verified success. [Approval screenshot](screenshots/operation-approval.png)
3. Requested an interrupted start and observed the unresolved operation. [History before reconciliation](screenshots/operations-history.png) shows that intermediate state. Read-only reconciliation then confirmed success. A new inventory sync preserved the active status. The page fit a 375 × 812 viewport.

To reproduce the browser run, start the isolated services below, install Chromium with `pnpm --filter @cloudpilot/web exec playwright install chromium`, set `$env:TEST_MANAGEMENT = 'true'` and run `pnpm --filter @cloudpilot/web test:e2e --workers=1`. Optionally set `PHASE3_EVIDENCE` to an absolute output directory before starting Playwright.

## Run locally

Follow [Mock management setup](../SETUP.md#mock-management). Check both database URLs before migrating. Use a disposable database and an isolated, initialized TLS vault with all three AppRoles.

```powershell
pnpm install --frozen-lockfile
docker compose up -d postgres redis
pnpm build
pnpm db:migrate
$env:CLOUDPILOT_USE_APPROLE = 'true'
pnpm dev
```

In a second PowerShell session at the repository root, run the independent worker.

```powershell
$env:CLOUDPILOT_USE_APPROLE = 'true'
pnpm operations
```

Open [the console](http://127.0.0.1:5173). Connect a Mock Cloud sandbox under **Cloud Accounts**, wait for discovery, enable **Management access** and open **Compute → Inspect**.

## Limitations and rollout

- The original secure container references the former `CloudPilet` checkout and remains in a restart loop. The original PostgreSQL, Redis and development OpenBao containers reported healthy. Development OpenBao does not permit management. Follow [checkout recovery](../security/OPENBAO_HARDENING.md#recover-after-a-checkout-move) and [the two-role upgrade](../security/OPENBAO_HARDENING.md#upgrade-a-two-role-installation) before using the existing installation. Preserve the original data volume and unseal material.
- PostgreSQL and OpenBao commit independently. A version mismatch blocks execution and may require operator review. Unknown results keep the lock until reconciliation resolves them. Inventory older than 15 minutes requires another sync. Operation history is unpaginated.
- The mock receipt simulates provider read-back. Simulated snapshots have no restore capability. Local checks provide no evidence of real provider latency, permissions, recovery guarantees or live behavior.

## Rollback

1. Block new requests, cancel pending work, drain the queue and reconcile unknown results using the [recovery guide](../RESOURCE_ACTIONS.md#failure-recovery). Keep unresolved locks in place. Stop the dedicated worker after active operations settle.
2. Revoke mock management grants while the new API is available. Preserve audit evidence, a verified PostgreSQL backup and a protected vault backup. Retire only the new operations identity after stopping its consumers. Keep inventory credentials intact.
3. Redeploy the verified pre-milestone source from `36276014d3565ac64a536fb378595a21bb9e72eb`. A separate checkout can be created with `git worktree add --detach ../CloudPilot-phase2 3627601`. Its 134 source files match the local checkpoint in ignored `build/phase3-base`. Neither checkpoint contains runtime credentials.
4. Restore the intended configuration and absolute CA paths in the separate checkout, run `pnpm install --frozen-lockfile`, `pnpm build` and `pnpm dev`. Verify API health, authentication and an inventory sync. Keep the existing database, migration journal, vault and volumes. There is no destructive down migration. A database restore requires a separate reviewed recovery plan.

## Recommended next milestone

Review the mock controls and independently accept the read-only Cloudflare integration first. Then scope Cloudflare DNS management to a separate permission and test it against fixtures. Require explicit approval naming the account, resource, operation and impact before any live change. AWS and DigitalOcean compute remain gated on their respective inventory acceptance.

## Files changed

### Created

- `apps/api/src/` — `management.test.ts`
- `apps/api/src/routes/` — `operations.ts`
- `apps/web/e2e/` — `management.spec.ts`
- `apps/web/src/components/` — `Management.tsx`, `ResourceManagement.tsx`
- `apps/worker/src/` — `operation-processor.test.ts`, `operation-processor.ts`, `operations.ts`
- `docs/` — `PHASE_3_CHECKLIST.md`, `RESOURCE_ACTIONS.md`
- `docs/testing/` — `PHASE_3_REPORT.md`
- `docs/testing/screenshots/` — `operation-approval.png`, `operation-preview.png`, `operations-history.png`
- `infra/openbao/policies/` — `operations-policy.hcl`
- `packages/db/drizzle/` — `0002_operation_foundation.sql`
- `packages/db/drizzle/meta/` — `0002_snapshot.json`
- `packages/db/src/` — `operations.ts`
- `packages/provider-core/src/` — `actions.ts`
- `packages/providers-mock/src/` — `management.test.ts`, `management.ts`
- `packages/shared/src/` — `operations.ts`

### Modified

- `.github/workflows/` — `ci.yml`
- `./` — `README.md`, `package.json`
- `apps/api/src/` — `app.ts`, `audit.ts`
- `apps/api/src/routes/` — `cloud-accounts.ts`, `inventory.ts`
- `apps/web/src/` — `App.tsx`
- `apps/web/src/components/` — `ConsoleShell.tsx`, `ResourcesView.tsx`
- `apps/web/src/lib/` — `api.ts`
- `apps/worker/` — `package.json`
- `apps/worker/src/` — `processor.ts`
- `docs/` — `ARCHITECTURE.md`, `DESIGN.md`, `IMPLEMENTATION_PLAN.md`, `SETUP.md`
- `docs/security/` — `OPENBAO_HARDENING.md`
- `infra/openbao/policies/` — `api-policy.hcl`
- `infra/openbao/scripts/` — `bootstrap.mjs`, `verify-hardening.mjs`
- `packages/db/drizzle/meta/` — `_journal.json`
- `packages/db/src/` — `db.test.ts`, `index.ts`, `schema.ts`
- `packages/provider-core/src/` — `index.ts`, `registry.ts`, `types.ts`
- `packages/providers-mock/src/` — `index.ts`
- `packages/secrets/src/` — `openbao.ts`, `ref.ts`
- `packages/shared/src/` — `index.ts`, `rbac.ts`
