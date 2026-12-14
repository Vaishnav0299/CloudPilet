# Phase 5 monitoring and stabilization report

14 December 2026 · Local implementation and verification · Pull-request CI pending

## Repository and rollout

| Check | Result |
| --- | --- |
| Branch and starting HEAD | Clean `main` at `3d6778e17e6683a0ef897f977a4a350695d6bee8` |
| Ending HEAD | `3d6778e17e6683a0ef897f977a4a350695d6bee8` with local changes. No commit or push |
| GitHub | [Run 49217085489](https://github.com/Vaishnav0299/CloudPilot/actions/runs/49217085489) passed both verification and E2E for the starting commit. The new changes have no GitHub Actions run yet |
| Checkpoint | 183 tracked files verified by SHA-256 in ignored `build/phase5-base`. No runtime secrets or application data |
| Toolchain | pnpm 10.0.0, Turborepo 2.11.14 and Node 24.12.0 locally. CI uses Node 22. Workspace and lockfile unchanged |

[Stabilization and migration readiness](PHASE_4_1_READINESS.md) documents the gate before implementation. The baseline passed 93 Vitest cases, all four browser flows and all four pnpm checks. Concurrent PGlite startup approached the five-second Cloudflare case deadline. Database setup now has a separate fixture. No existing test or request assertion was disabled or given a longer deadline.

### Persistent services

- The operator authorized the hardened OpenBao checkout rebind and controlled unseal. The existing volume and keys were retained. The service returned HTTP 200 over verified TLS and passed the existing API and inventory AppRole policy checks. The missing operations role was left unchanged. A separate temporary vault verified restart persistence, controlled unseal, root rejection, permissions and denial across all three roles. Restoring the original vault backup remains untested.
- Hosted Supabase was inspected read-only. The existing journal matches 0000 and 0001. Migrations 0002, 0003 and 0004 remain pending, subject to explicit approval, a verified protected backup and a suitable direct or session connection. No hosted records were created or modified.
- The additive [0004 migration](../../packages/db/drizzle/0004_observability_foundation.sql) stores definitions on sources and a bounded sample per run. It introduces nine RLS-enabled tables for sources, targets, runs, uptime configuration and results, rules, instances, notifications and maintenance. Earlier SQL is unchanged. Disposable PostgreSQL 17 passed fresh installation, incremental migration, repeat invocation and independent custom-format dump and restore. The restored database contained five journal entries, 50 application tables, 27 RLS-enabled tables and the original synthetic workspace.

## Scope and test evidence

The [architecture](../monitoring/ARCHITECTURE.md) describes the independent BullMQ worker, claimed and scheduled runs, resource identity, history, maintenance and failure recovery. [Capabilities](../monitoring/PROVIDER_CAPABILITIES.md) distinguish simulation and HTTP fixtures from actual local service metrics. All cloud infrastructure metrics are simulated. No external uptime request, live provider access, billing import, paid operation or resource change was performed.

### Local checks

Each Turbo command uses `--concurrency=1 --output-logs=errors-only` to limit memory. Task totals include shared build dependencies and must not be added across commands.

| Command | Passed |
| --- | --- |
| `pnpm lint` | 15 of 15 tasks |
| `pnpm check-types` | 15 of 15 tasks |
| `pnpm build` | 9 of 9 tasks |
| `pnpm test` | 15 of 15 tasks, 116 Vitest cases |
| Playwright Chromium through the isolated console | 5 of 5, one worker, 1.6 minutes |

Vitest breakdown by package is API 12, web 3, worker 49, database 1, provider-core 3, Cloudflare 11, Mock Cloud 21, secrets 7 and shared 9. The 23 added checks cover contracts, duplicate and out-of-order samples, identity changes, missing and stale data, failed and interrupted workers, tenant boundaries, RBAC, query limits, redaction, DNS and destination controls, alert thresholds, deduplication, maintenance and recovery.

Playwright exercised console inventory and RBAC, intercepted Cloudflare, simulated operations, billing and monitoring. The disposable stack used a unique marker verified through the web proxy, PostgreSQL on 15436, Redis on 16383, TLS OpenBao on 18206, API on 13043 and Vite on 15175. Every flow now requires the identity check. A separate negative test rejected an absent identifier before network access and a mismatched identifier after a single GET to a local health stub, with zero writes. The monitoring scenario uses a deterministic HTTP 200 response and a 12 ms fixture latency. It exercises an expected 204 failure and subsequent recovery to expected 200. The CI definition starts the dedicated worker and enables these fixtures. The final browser assertion waited for a completed missing-data run and verified five explicit unknown readings and no false zero percentages.

The three temporary Compose projects were stopped and removed without volume removal. The disposable vault files, test keys and process snapshots were cleaned up. The four original containers remained healthy, the original Raft volume retained its creation timestamp and all 183 rollback files remained available.

### Browser evidence

- [Resource Monitoring and inventory coverage](screenshots/monitoring-resource.png)
- [Monitoring Overview during a high CPU episode](screenshots/monitoring-overview.png)
- [Infrastructure Metrics and run history](screenshots/monitoring-metrics.png)
- [Missing measurements](screenshots/monitoring-missing.png)
- [Resolved alert and in-app notifications](screenshots/monitoring-alerts.png)
- [Uptime failure and recovery history](screenshots/monitoring-uptime.png)

### Monitoring API

All paths are relative to `/api/workspaces/:workspaceId/monitoring`. Reads require membership. Refresh is allowed for operators, admins and owners. Configuration and shared read acknowledgements are limited to admins and owners.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/summary` | Scoped resources, targets, health, rules and notification feed |
| GET | `/targets/:id/series` | History with 1–168 hours and at most 240 runs |
| POST | `/targets` | Start simulated compute monitoring |
| POST | `/uptime` | Enroll an approved workspace origin |
| POST | `/targets/:id/collect` | Request a deduplicated refresh |
| POST | `/targets/:id/settings` | Change interval, pause, scenario or expected status |
| POST | `/targets/:id/maintenance` | Mute evaluation for 0–1440 minutes, zero ends the window |
| POST | `/rules` | Create a rule with a consecutive check count |
| POST | `/notifications/:id/read` | Acknowledge an in-app notification |

### Isolation, telemetry and consumption

Default Compose services are PostgreSQL on 5433, Redis and development OpenBao. The hardened vault uses the separate secure Compose file. The optional [monitoring profile](../monitoring/PROMETHEUS.md) ran in its own project. Docker reported two services on an internal network with zero published ports. Both health checks and `promtool check config` passed. The single scrape target was up. The validator checked all 37 series for numeric values, fixed service labels and no additional fields. PostgreSQL, Redis, OpenBao and the four worker health gauges reached 1. Job duration counters were present for inventory, operations, billing and monitoring. Health values dropped to zero when worker snapshots expired. No sensitive strings appeared in the checked telemetry or monitoring responses. A pattern scan of the changed text files found no private key blocks, hosted database URLs with credentials or matching vault or GitHub token patterns. This is a limited check.

The following is one local Docker stats sample during the guarded browser suite. CPU values fluctuate with the workload. These measurements exclude the existing local services, browser, Vite and Docker VM overhead.

| Disposable service | Memory / limit | CPU |
| --- | --- | --- |
| Prometheus | 23.35 / 384 MiB | 4.27% |
| Snapshot bridge | 16.02 / 64 MiB | 0.00% |
| TLS OpenBao | 32.16 / 256 MiB | 1.16% |
| PostgreSQL | 197.2 / 384 MiB | 0.77% |
| Redis | 5.75 / 96 MiB | 0.54% |

A nearby process snapshot measured approximately 90.9 MiB RSS for the API, 67.1 for inventory, 62.0 for operations, 64.2 for billing and 60.0 for monitoring. The optional Docker pair used 39.37 MiB in this sample. These figures describe a small fixture workload and do not establish production sizing.

## Limitations and next milestone

- Local verification does not satisfy the outstanding remote CI gate. Run the changes through a reviewed branch and pull request before release.
- The original operations AppRole and hosted schema remain rollout dependencies. Verify a backup and rehearse the release in approved staging. The monitoring worker itself requires no vault role.
- No live cloud monitoring adapter is enabled. [Phase 2–4 backlog](../IMPLEMENTATION_PLAN.md#unfinished-work-at-the-phase-5-boundary) tracks remaining inventory, resource operations, live billing, allocation, forecasting and notifications. Before live billing, distinguish confirmed zero charges from missing periods.
- The dashboard lists the first 500 resources, up to 100 monitors and the latest 100 notifications per workspace. Rules cannot yet be edited or removed in the console. Monitoring has no automatic remediation. Outbound notification delivery is deferred.
- Uptime supports only approved root origins and public IPv4-only DNS answers. Mixed or IPv6-only answers are denied. A separately authorized external acceptance test is pending. See [network policy](../monitoring/UPTIME.md).
- Internal metrics cover one local process per service type. The private Prometheus dataset is temporary. The API watcher requires database access. Full telemetry pipelines and large-scale storage remain deferred.

## Rollback

1. Pause affected monitors. Stop the monitoring worker and disable `MONITORING_ENABLED` on the API and other processes. Restart those processes to remove the watcher and snapshot writers.
2. Stop only the optional services with `docker compose --profile monitoring stop prometheus exporter` in the same project used at startup. The temporary process metrics disappear on stop. Workspace history remains in PostgreSQL.
3. Preserve current work. Use a separate checkout at `3d6778e17e6683a0ef897f977a4a350695d6bee8` or the verified local source checkpoint. Rebuild with the pinned pnpm toolchain. Confirm that the target has the schema required by that revision before serving traffic.
4. Leave the additive tables, journal and all Docker volumes intact. Never reset the database or bootstrap an existing vault. Use a protected backup restored into a separate database for any approved data recovery. Verify the journal, workspace counts, vault readiness, login and inventory before redirecting traffic. Keep the recovered OpenBao mounts pointing at the valid checkout.

## Files changed

Repository-relative paths below exclude ignored build products, test runtime files, local configuration and secret material.

### Modified (31)

- `.env.example`
- `.github/workflows/ci.yml`
- `README.md`
- `apps/api/src/api.test.ts`
- `apps/api/src/app.ts`
- `apps/api/src/index.ts`
- `apps/api/src/routes/finops.ts`
- `apps/web/e2e/verify-stack.ts`
- `apps/web/playwright.config.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/components/ConsoleShell.tsx`
- `apps/worker/package.json`
- `apps/worker/src/billing.ts`
- `apps/worker/src/index.ts`
- `apps/worker/src/operations.ts`
- `docker-compose.yml`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/IMPLEMENTATION_PLAN.md`
- `docs/SETUP.md`
- `package.json`
- `packages/db/drizzle/meta/_journal.json`
- `packages/db/src/db.test.ts`
- `packages/db/src/index.ts`
- `packages/db/src/schema.ts`
- `packages/provider-core/src/index.ts`
- `packages/provider-core/src/types.ts`
- `packages/providers-mock/src/index.ts`
- `packages/shared/src/index.ts`
- `packages/shared/src/rbac.ts`
- `turbo.json`

### Created (36)

- `apps/api/src/monitoring.test.ts`
- `apps/api/src/routes/monitoring.ts`
- `apps/api/src/telemetry.ts`
- `apps/web/e2e/monitoring.spec.ts`
- `apps/web/src/components/Monitoring.tsx`
- `apps/worker/src/monitor-processor.test.ts`
- `apps/worker/src/monitor-processor.ts`
- `apps/worker/src/monitoring.ts`
- `apps/worker/src/telemetry.ts`
- `apps/worker/src/uptime.test.ts`
- `apps/worker/src/uptime.ts`
- `docs/PHASE_5_CHECKLIST.md`
- `docs/monitoring/ALERTING.md`
- `docs/monitoring/ARCHITECTURE.md`
- `docs/monitoring/METRIC_NORMALIZATION.md`
- `docs/monitoring/PROMETHEUS.md`
- `docs/monitoring/PROVIDER_CAPABILITIES.md`
- `docs/monitoring/UPTIME.md`
- `docs/testing/PHASE_4_1_READINESS.md`
- `docs/testing/PHASE_5_REPORT.md`
- `docs/testing/screenshots/monitoring-alerts.png`
- `docs/testing/screenshots/monitoring-metrics.png`
- `docs/testing/screenshots/monitoring-missing.png`
- `docs/testing/screenshots/monitoring-overview.png`
- `docs/testing/screenshots/monitoring-resource.png`
- `docs/testing/screenshots/monitoring-uptime.png`
- `infra/monitoring/exporter.mjs`
- `infra/monitoring/prometheus.yml`
- `packages/db/drizzle/0004_observability_foundation.sql`
- `packages/db/drizzle/meta/0004_snapshot.json`
- `packages/db/src/monitoring.ts`
- `packages/db/src/telemetry.ts`
- `packages/provider-core/src/monitoring.ts`
- `packages/providers-mock/src/monitoring.test.ts`
- `packages/providers-mock/src/monitoring.ts`
- `packages/shared/src/monitoring.ts`
