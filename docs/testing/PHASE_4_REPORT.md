# Phase 4 implementation and verification report

14 December 2026 · FinOps foundation · Mock Cloud

## Scope

CloudPilot now synchronizes a deterministic mock billing statement and supports cost analysis, advisory budgets and in-app alerts. The existing inventory, management approval workflow, pnpm workspace and dependency versions remain in place. The [audit checklist](../PHASE_4_CHECKLIST.md) distinguishes the earlier phase evidence from outstanding provider acceptance.

| Status | Capability |
| --- | --- |
| Implemented and tested locally | Independent payer identity, optional infrastructure mappings, dedicated queue and worker, versioned daily charges, exact currency handling, Cost Explorer, dashboard, usage, credits, budgets and alert acknowledgments |
| Mock-tested | Daily charges in USD or INR, usage, estimate flags, taxes, credits, refunds, discounts, adjustments, pagination, historical revisions, interruption and retries |
| Live-tested | No cloud billing provider, payment, commercial data export or infrastructure action. The existing Cloudflare inventory browser test used intercepted responses. |
| Deferred | AWS, DigitalOcean, Cloudflare and other real billing providers, billing secret provisioning, forecasts and forecast thresholds, anomaly detection, optimization, allocation rules, imports, invoice reconciliation, reports and outbound notifications |

## Architecture and permissions

The [API and synchronization reference](../finops/ARCHITECTURE.md#api) lists each route under `/api/workspaces/:workspaceId/finops`. The independent billing adapter is optional. Only Mock Cloud declares charge and usage support. It needs no provider permissions and cannot receive infrastructure credentials. A new source with a secret reference fails closed in the mock worker. See the [provider matrix](../finops/PROVIDER_CAPABILITIES.md).

Owners and admins can create a payer, change mappings, synchronize, configure currencies, record historical rates, create budgets and acknowledge shared alerts. Operators have read access. Viewers cannot read financial data. The API uses existing Better Auth sessions, server-side membership and permission checks, typed requests, write-origin checks and audit records. All account access is scoped to a workspace.

PostgreSQL is authoritative for run state. BullMQ carries three IDs. A worker lease, page cursor, version checks and a single active run per payer protect against replay. Staged data becomes readable through a daily pointer only after the whole requested range validates. Recovery never discards the last published version because a subsequent request failed. Mapping multiple infrastructure accounts does not multiply costs.

## Migration

Generated [0003_finops_foundation.sql](../../packages/db/drizzle/0003_finops_foundation.sql) with `pnpm --filter @cloudpilot/db exec drizzle-kit generate --name finops_foundation`. The migration adds 18 tables with row-level security enabled. The trusted local database owner executes backend queries. No public database client policy is granted.

| Purpose | Tables |
| --- | --- |
| Identity and ingestion | `billing_accounts`, `billing_sources`, `billing_mappings`, `billing_sync_runs` |
| Ledger and exchange rates | `cost_records`, `billing_daily`, `billing_settings`, `exchange_rates` |
| Budget decisions | `budgets`, `budget_evaluations`, `budget_alerts` |
| Reserved for later capabilities | `billing_invoices`, `billing_credits`, `cost_forecasts`, `cost_anomalies`, `cost_recommendations`, `allocation_rules`, `notification_channels` |

`node packages/db/dist/migrate.js` ran on disposable PostgreSQL 17. Upgrading a three-entry journal and repeating the migration left exactly four entries. Fresh installation also reached four entries and 18 RLS-enabled tables. The isolated database reported 11 NUMERIC(38,9) columns across the six active money-bearing tables. Migrations 0000–0002 were preserved. No schema update was applied to the configured Supabase project.

## Financial checks

The [billing model](../finops/BILLING_MODEL.md) and [FOCUS mapping](../finops/FOCUS_MAPPING.md) document the calculation boundaries. No FOCUS conformance claim is made.

- Signed billionths preserve the difference between 0.3 and 0.299999999. Decimal conversion of 23.98 at the fixture rate 83.6423 yields 2005.742354. Negative half-billionth ties round away from zero.
- Two payers with 12.42 USD and 745.2 INR stay separate until a matching mock INR-to-USD rate of 0.01 is recorded. The converted total is 19.872 USD. The inverse direction stays unavailable.
- The ten-day fixture has 26 source lines and 240 compute hours. Credits, discounts, tax, refunds, adjustments and the subscription net to 5.53 in addition to usage. Six missing list amounts prevent an apparent complete list total.
- A revised line increases the complete total by exactly 1. Failed pages leave the old total unchanged. Tests cover repeated delivery, duplicate line IDs, identity swaps, rate limits and timeouts.
- An amount of 49.999999999 stays below the 50 percent threshold of a 100 budget. Missing conversions withhold alerts. Subsequent evaluations do not duplicate a threshold event. See [budget semantics](../finops/BUDGET_ENGINE.md).

After the final browser run, a separate PostgreSQL aggregation compared each published daily amount to its underlying source lines for the budget period. All 14 published days matched. The latest budget evaluation, daily aggregate sum and line-item sum each yielded 76.890000000 USD in simulated charges. Both sync runs succeeded, with two unique alerts and one acknowledgment. Both Phase 3 simulated operations also succeeded.

## Tests executed

| Command or check | Result |
| --- | --- |
| `pnpm.cmd exec turbo run lint check-types build test --concurrency=2 --force --output-logs=errors-only` | Baseline 36/36 uncached in 2m 44.818s. The expanded parallel run passed 31 tasks before one existing Cloudflare integration case exceeded its five-second timeout. |
| `pnpm.cmd exec turbo run lint check-types build test --concurrency=1 --output-logs=errors-only` | All 36 passed in 57.369s, including 31 cached successes. The same Cloudflare test took 1.75s with its original timeout. |
| `pnpm --filter @cloudpilot/worker exec vitest run src/billing-processor.test.ts` | Eight passed during development. Additional cases ran in the full suite. |
| `pnpm --filter @cloudpilot/api exec vitest run src/finops.test.ts` | Three passed during development. Additional cases ran in the full suite. |
| `node infra/openbao/scripts/bootstrap.mjs`, `node infra/openbao/scripts/verify-hardening.mjs` and `node infra/openbao/scripts/unseal.mjs` | Isolated copies using their own project, data, credentials and TLS listener on 18205 passed role isolation, denied writes, secret purge, sealed restart, unseal and persistence checks. |
| `node node_modules/@playwright/test/cli.js test --workers=1 --reporter=line` in `apps/web` | Isolated baseline 3 passed in 32.1s. Focused FinOps test passed in 19.2s after correcting the payer selector and read label. Final 4/4 passed in 55.6s with both additional suites enabled. |

The final Vitest total was 93 passed across shared 9, database 1, secrets 7, provider core 3, mock 16, Cloudflare 11, API 10, worker 33 and web 3. Focused runs overlap the full suite. The remote GitHub Actions workflow was updated but has not been executed here.

## Security and test isolation

Regression checks include swapped workspace IDs, cross-tenant foreign keys, duplicate payer and mapping conflicts, denied roles, unsupported providers, injected credential fields, origin validation, redaction, worker interruption, source-version changes and unknown currency conversion. No real billing credentials were used.

During the initial baseline, the default API and console ports were occupied. Browser fixtures reached the existing application and created three test users, three workspaces and two mock connections. With explicit approval, cleanup verified exact ownership, no other members, zero resources, zero invitations and both fixture credential values. The cleanup removed only those test identities and associated records, purged the two test secrets and verified removal of the test queue jobs. Later runs used dedicated ports 13042 and 15174 with PostgreSQL on 15435 and Redis on 16382. The FinOps suite and CI now require a matching test identifier through the console proxy before fixture creation. An independent Node check with mocked health responses rejected a missing identifier and an API mismatch, then accepted a matching response. For legacy runs without the FinOps flag, set the identifier explicitly to activate this guard.

## Browser evidence

The browser exercises the actual local Better Auth, API, inventory worker, operation worker, billing worker, Redis, database and test vault. It checks the existing inventory and management journeys alongside simulated billing.

1. A workspace starts with no payer. Map a mock inventory account, request the first sync and review the [overview](screenshots/finops-overview.png).
2. Select the payer and group by category. Review signed values, separate units, reporting and native amounts in [Cost Explorer](screenshots/finops-explorer.png). Switching to list cost shows the missing-measure warning.
3. Create two thresholds, acknowledge one and repeat the sync. The [budget view](screenshots/finops-budgets.png) displays the shared status. The test checks for duplicate alerts, mobile overflow and local or session storage leakage. Invoices and reports are checked as disabled.

## Running the project

Follow [simulator setup](../SETUP.md#finops-simulator) on a disposable local configuration. Verify the target of both database URLs before migration.

```powershell
pnpm install --frozen-lockfile
docker compose up -d
pnpm build
pnpm db:migrate
pnpm dev
```

Run `pnpm billing` in a second terminal. Use **FinOps → Billing Accounts** to add a mock payer. For the complete browser suite also configure the three test AppRoles, run `pnpm operations`, use matching `CLOUDPILOT_E2E_ID` values for the API and Playwright and enable both `TEST_MANAGEMENT` and `TEST_FINOPS`. Run `pnpm --filter @cloudpilot/web test:e2e --workers=1` against the isolated console.

## Known limitations

- The configured hosted database lacked the Phase 3 resource_operations table during the audit. Review outstanding migrations 0002 and 0003 with a backup before rollout. The existing hardened OpenBao container still references the old checkout. [Recovery guidance](../security/OPENBAO_HARDENING.md#recover-after-a-checkout-move) applies before running management locally.
- Billing uses a daily simulator, dated manual FX rates, one reporting currency and row-level rounding. Estimates may change. No invoice, free-tier balance or promotional balance is inferred. Corrections to recorded rates currently require operator review.
- Cost Explorer groups a bounded date range in API memory. Sync history shows 50 runs, budget history 100 entries and the alert list 100 entries. Revision retention, large exports, real provider quotas and large-scale performance require separate acceptance.
- Budgets are advisory and evaluated on financial events. No automated cost control exists. See [forecasting](../finops/FORECASTING.md) and [optimization](../finops/OPTIMIZATION.md) for deferred prerequisites.

## Rollback

1. Pause new billing submissions. Let in-flight imports finish, then stop the billing worker. Retain the billing queue, PostgreSQL records and audit trail. A pending import is safe to leave unpublished.
2. Verify a protected PostgreSQL backup and preserve existing OpenBao material, configuration and volumes. The checkpoint excludes secrets.
3. Use a separate checkout of the verified pre-Phase 4 commit with `git worktree add --detach ../CloudPilot-phase3 6d197b6`. All 156 files match the saved source checkpoint in `build/phase4-base` after line-ending normalization.
4. Restore the intended environment and CA paths. Run `pnpm install --frozen-lockfile`, `pnpm build` and `pnpm dev`. Restore the previous operation service only where configured. Verify authentication, workspace access and inventory. Leave the additive tables and migration journal intact. Database restoration requires a separate reviewed recovery plan.

## Next milestone

Review mock acceptance and prepare a read-only AWS billing adapter using documented least-privilege access, isolated billing credentials, payer hierarchy validation, bounded requests and cost controls. Use fixtures before authorizing any paid API request. DigitalOcean and Cloudflare follow separately.

## File inventory

### Created

- `apps/api/src/` — `finops.test.ts`
- `apps/api/src/routes/` — `finops.ts`
- `apps/web/e2e/` — `finops.spec.ts`, `verify-stack.ts`
- `apps/web/src/components/` — `FinOps.tsx`
- `apps/worker/src/` — `billing-processor.test.ts`, `billing-processor.ts`, `billing.ts`
- `docs/` — `PHASE_4_CHECKLIST.md`
- `docs/finops/` — `ARCHITECTURE.md`, `BILLING_MODEL.md`, `BUDGET_ENGINE.md`, `FOCUS_MAPPING.md`, `FORECASTING.md`, `OPTIMIZATION.md`, `PROVIDER_CAPABILITIES.md`
- `docs/testing/` — `PHASE_4_REPORT.md`
- `docs/testing/screenshots/` — `finops-budgets.png`, `finops-explorer.png`, `finops-overview.png`
- `packages/db/drizzle/` — `0003_finops_foundation.sql`
- `packages/db/drizzle/meta/` — `0003_snapshot.json`
- `packages/db/src/` — `finops.ts`
- `packages/provider-core/src/` — `billing.ts`
- `packages/providers-mock/src/` — `billing.ts`
- `packages/shared/src/` — `finops.test.ts`, `finops.ts`

### Modified

- `.github/workflows/` — `ci.yml`
- `./` — `README.md`, `package.json`, `turbo.json`
- `apps/api/src/` — `app.ts`
- `apps/web/` — `playwright.config.ts`
- `apps/web/src/` — `App.tsx`
- `apps/web/src/components/` — `ConsoleShell.tsx`
- `apps/worker/` — `package.json`
- `docs/` — `ARCHITECTURE.md`, `DESIGN.md`, `IMPLEMENTATION_PLAN.md`, `SETUP.md`
- `packages/db/drizzle/meta/` — `_journal.json`
- `packages/db/src/` — `db.test.ts`, `index.ts`, `schema.ts`
- `packages/provider-core/src/` — `index.ts`, `types.ts`
- `packages/providers-mock/src/` — `index.ts`
- `packages/shared/src/` — `index.ts`, `rbac.ts`
