# Phase 6 verification report

## Hosted migration incident

On 14 December 2026 the assistant ran the repository migrator against the hosted Supabase target without authorization. A temporary environment setup was unavailable when a shell command was assembled. The local Compose command failed, and PowerShell continued to the migrator. It loaded the checkout's default connection. This violated the explicit instruction to leave hosted migrations pending.

Read-only inspection confirmed 0002, 0003 and 0004 in one transaction. Creation statement statistics for the three corresponding modules were timestamped 11:51:19–11:51:30 IST during that command. Transaction commit timestamps were disabled. The 11 operations, 18 billing and 9 monitoring tables were present with RLS enabled. This check alone cannot establish that every access policy, backup or prior record is intact. Application records were not inspected. No hosted rollback, security migration or further hosted writes were attempted.

The subsequent test migrator uses a fixed loopback connection without loading environment files. The repository migrator now blocks implicit remote targets, requires an explicit destination match for any remote deployment, and blocks remote targets in marked browser runs. Do not revert the hosted schema automatically. Review database logs, grants, pre-change backup availability and the impact of the new tables with the database owner before any further deployment.

## Release dependencies

The original operations AppRole remains missing and backup restoration for the original vault is unverified. The original vault was untouched in this phase. The [prior backlog](../IMPLEMENTATION_PLAN.md#unfinished-work-at-the-phase-5-boundary) still includes live Cloudflare acceptance and other providers, real billing, monitoring and infrastructure operations.

## Review and release status

On 14 December 2026 the local checkout began on a clean `main`. Starting and ending HEAD are both `25545ac3cfb45bed1f5414907c78e16c1724dda7`. Local origin/main and GitHub main agreed at the gate. The [Phase 5 GitHub Actions run](https://github.com/Vaishnav0299/CloudPilot/actions/runs/49225171679) completed successfully for both the lint, typecheck, build and test job and the Playwright job. Changes here are local and uncommitted. Phase 6 has no remote CI result. Release remains blocked pending the incident review and independent approvals.

The audit covered the Phase 1 baseline in the implementation plan, the Phase 2–5 reports and backlog, authentication, workspace membership, redaction, operations, secret references and role policies. There was no separate Phase 1 report. The rollback checkpoint contains 219 tracked files copied and verified by SHA-256 under ignored `build/phase6-base`. It contains source files only. It cannot recover hosted data.

## What changed

- The provider registry now accepts a separate optional security adapter. Only Mock Cloud implements it. Six deterministic scenarios exercise complete, missing, partial, denied and failed discovery. The [rule catalog](../security/RULE_ENGINE.md) describes all 18 version 1 checks, their metadata requirements and weights.
- The separate [BullMQ worker](../security/ARCHITECTURE.md) performs manual and scheduled runs. It validates scope at claim and publication, limits concurrent work, bounds attempts and recovers interrupted runs. Job payloads contain identifiers only.
- A [finding](../security/FINDINGS.md) retains its evidence and history through incomplete discovery. Resolution requires a passing reevaluation in a successful assessment. Recurrence starts a new episode. Policy updates create revisions. A second eligible person must decide a time-limited risk exception.
- The console includes six pages, scoped filters, in-app notices and versioned [custom technical controls](../security/COMPLIANCE.md). The [credential view](../security/CREDENTIAL_LIFECYCLE.md) separates local connection metadata from simulated IAM roles. [Remediation](../security/REMEDIATION.md) supports advice and eligible preview requests. Management still owns confirmations, prerequisites and approvals.
- The optional local Trivy report reader validates a limited set of advisory fields. Only parser fixtures were tested. No scanner ran or updated dependencies.

## Database verification

[0005_security_foundation.sql](../../packages/db/drizzle/0005_security_foundation.sql) adds security_rules, security_sources, security_runs, security_control_results, security_findings, security_finding_events, security_policies and security_exceptions. Composite foreign keys bind dependent records to their workspace and account. Unique indexes bound open exceptions and active assessments. Previous migrations and snapshots were preserved.

All 0005 checks used isolated PostgreSQL 17 on loopback port 15436. The test harness fixed the host, port and allowed databases. The fresh path and upgrade from 0004 each reached six journal rows and 58 public tables. The upgrade preserved the five existing synthetic workspaces. A repeat migration kept the same journal length. All eight new tables had RLS enabled with no browser policies.

After the browser tests, a custom-format dump was restored to a new database inside that same container. Counts matched across source and restore.

| Journal entries | Public tables | Workspaces | Runs | Control results | Findings | Events |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | 58 | 13 | 5 | 170 | 57 | 98 |

On the restored database, a temporary role with schema usage and SELECT on the eight tables, without RLS bypass, saw zero rows in each table. The role creation and grants were rolled back and absence of the role was verified. The application also enforces tenant filters because a trusted backend database connection can bypass RLS. This rehearsal covers only the local synthetic database.

## Workspace API

All 19 routes are relative to `/api/workspaces/:workspaceId/security`. See the [router](../../apps/api/src/routes/security.ts) for schemas and the [role matrix](../security/ARCHITECTURE.md#boundaries) for authorization. Paged requests default to 25 results with a maximum page size of 100.

| Purpose | GET | POST |
| --- | --- | --- |
| Coverage and provider support | `/overview`, `/capabilities`, `/credentials` | |
| Assessments | `/assessments`, `/controls` | `/assessments`, `/schedule` |
| Findings | `/findings`, `/findings/:id` | `/findings/:id/acknowledge`, `/findings/:id/review` |
| Remediation | `/findings/:id/remediation` | `/findings/:id/operation` |
| Policy and risk decisions | `/policies`, `/exceptions` | `/policies`, `/exceptions`, `/exceptions/:id/decision` |
| In-app notices | Included in overview | `/notifications/:id/read` |

## Simulated assessment coverage

The default mixed scenario evaluated six inventory resources plus the mock identity scope. The database backup field was missing and DNS configuration was unsupported. The run succeeded with the following outcomes.

| Applicable | Passed | Failed | Unknown | Unevaluated | Excluded | Coverage | Score |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 34 | 13 | 19 | 1 | 1 | 0 | 94% | 28/100 |

Coverage is the floor of 100 × 32 ÷ 34. Weighted passes total 55 and weighted failures total 137, giving the floor of 100 × 55 ÷ 192. The UI withheld a stale score after policy revision. A new compliant fixture produced 100/100 on eligible checks and resolved prior failures. Unsupported controls remain visible. None of these figures measures a real cloud account or establishes compliance.

## Regression and security verification

| Check | Phase 5 baseline | Phase 6 working tree |
| --- | --- | --- |
| pnpm lint | 15/15 tasks | 15/15 tasks |
| pnpm check-types | 15/15 tasks | 15/15 tasks |
| pnpm build | 9/9 tasks | 9/9 tasks |
| pnpm test | 15/15 tasks, 116 tests | 15/15 tasks, 136 tests |
| Playwright Chromium, one worker | 5/5 | 6/6 in 1.9 minutes |

The final Turbo checks ran sequentially with concurrency one. The Vitest total comprises API 17, web 3, worker 56, database 2, provider core 4, Cloudflare 11, Mock Cloud 27, secrets 7 and shared 9. The 20 added tests include six mock rule and scoring tests, seven worker tests, five API tests, one offline report test and one migration target guard test. The earlier baseline was forced. The final run reused cached dependency tasks.

Authentication, tenant and account mismatches, role restrictions, self-approval denial, policy version conflicts, false positives, expiration, operation matching, repeated queue delivery, notification deduplication, stale claims, timeouts and credential changes were exercised. Coverage includes all five control states and every rule under passing, failing and missing inputs. Partial, denied and failed scenarios preserved prior findings. Unrecognized response fields were rejected. The test target guard rejected implicit remote connections, mismatched confirmations, marked remote test targets and connection overrides.

The isolated database had zero matches for the tested secret markers in evidence or finding results and zero findings without a simulation label. These checks looked for fixture tokens, token and key names, secret reference fields and OpenBao paths. This is bounded test evidence. The worker does not load repository environment files or use a vault client. A dedicated least-privilege database role and isolated process environment still need deployment review.

The browser suite used a matching disposable stack ID, PostgreSQL, Redis on port 16383 and TLS OpenBao on port 18206. The vault checks exercised the three runtime roles, denied access, restart, unseal and persistence on the disposable service. Browser coverage included onboarding and inventory, intercepted Cloudflare responses, FinOps, management approval and recovery, monitoring and the new security workflow. The security scenario checked an empty account, assessment, notification acknowledgement, severity filtering, advisory guidance, finding acknowledgement, history, IAM metadata, controls, policy revision, stale results, reevaluation, resolution, redaction and mobile width.

## Browser evidence

[Overview](screenshots/security-overview.png) · [Findings](screenshots/security-findings.png) · [Assessment history](screenshots/security-history.png) · [Policies](screenshots/security-policy.png) · [Compliance controls](screenshots/security-controls.png) · [Credential security](screenshots/security-credentials.png)

## Resource use

These are individual samples during the one-worker browser suite on Windows. The Node security process used 55.38 MiB of working set and had accumulated 2.83 CPU seconds. The container readings below came from a separate Docker stats sample. They do not measure peaks or the entire machine.

| Isolated service | Memory | CPU at sample |
| --- | --- | --- |
| PostgreSQL | 147.4 MiB | 10.31% |
| Redis | 5.52 MiB | 0.93% |
| TLS OpenBao | 31.66 MiB | 53.57% |

The last application metrics snapshots showed API 66.19 MiB, inventory 41.77 MiB, operations 37.58 MiB, billing 33.18 MiB and monitoring 34.58 MiB resident. No additional container is required for security. Prometheus remains optional. Test processes and isolated containers were stopped. The temporary harness, synthetic vault files and five test metrics snapshots were removed. No Docker volumes were removed. The original four containers reported healthy.

## Run locally

Follow [the local setup guide](../SETUP.md#security-assessments) for explicit shell settings and prerequisites. Only on a fresh disposable stack, install with `pnpm install --frozen-lockfile`, start `docker compose up -d --wait`, then run `pnpm build`. Verify both database URLs point to the intended local database before `pnpm db:migrate`. Check each exit status. Run `pnpm dev` and `pnpm security` in separate terminals using matching local PostgreSQL and Redis settings. Open [the console](http://127.0.0.1:5173), connect Mock Cloud, wait for inventory and run an assessment. The security worker needs an explicit connection in its shell. The [test instructions](../SETUP.md#tests) cover the test identity marker and the additional flags for all six flows.

## Rollback

1. On a local test deployment, disable assessment schedules by setting the interval to zero. Let active work finish. Stop the security process and the Phase 6 API and web processes. Retain the database, queues and volumes.
2. Preserve the working tree. In a separate checkout of `25545ac3cfb45bed1f5414907c78e16c1724dda7`, verify the source against the checkpoint where available, install the frozen lockfile and build. The previous CLI lacks the new migration guard. Do not run it against a hosted database.
3. Keep the additive 0005 schema and journal intact. Validate the previous API, console and workers on an isolated copy before switching back. Confirm sign-in, workspace isolation, inventory and the applicable previous flows. Do not enable the security worker on a database lacking 0005.
4. For a required data recovery, have the owner review an independently restored backup, compare data and grants, and approve the recovery plan before any cutover. The unauthorized hosted 0002–0004 changes require separate incident review. A source rollback cannot reverse them. No automatic table drops, journal edits, vault changes or volume deletion are part of this plan.

## Limits and next milestone

Security assessment is available only for synchronized Mock Cloud scopes of 1–100 active resources. The UI lists the first 100 accounts and latest 100 in-app notices per account. Assessments retain history without pruning. Provider-side credential age, expiration, revocation and effective privileges may be unknown. There are no real provider security calls, external notifications, autonomous actions, certification claims or external framework mappings. No live security assessment, production capacity test or original vault recovery was performed.

First review the hosted incident with the database owner. Confirm backup recoverability, role grants and the original vault dependencies. Run the working tree through pull-request CI and review the migration plan before deployment. After acceptance, prioritize an opt-in read-only Cloudflare security adapter with documented permissions, bounded calls, fixtures and separate live approval. See the [provider matrix](../security/PROVIDER_CAPABILITIES.md) for the deferred integrations.

## Files changed

The working tree began clean. This list excludes ignored build output, test harness files and local configuration.

### Created

- `apps/api/src/routes/security.ts`
- `apps/api/src/security.test.ts`
- `apps/web/e2e/security.spec.ts`
- `apps/web/src/components/Security.tsx`
- `apps/worker/src/security-processor.test.ts`
- `apps/worker/src/security-processor.ts`
- `apps/worker/src/security-report.ts`
- `apps/worker/src/security.ts`
- `docs/PHASE_6_CHECKLIST.md`
- `docs/security/ARCHITECTURE.md`
- `docs/security/COMPLIANCE.md`
- `docs/security/CREDENTIAL_LIFECYCLE.md`
- `docs/security/FINDINGS.md`
- `docs/security/PROVIDER_CAPABILITIES.md`
- `docs/security/REMEDIATION.md`
- `docs/security/RULE_ENGINE.md`
- `docs/testing/PHASE_6_REPORT.md`
- `docs/testing/screenshots/security-controls.png`
- `docs/testing/screenshots/security-credentials.png`
- `docs/testing/screenshots/security-findings.png`
- `docs/testing/screenshots/security-history.png`
- `docs/testing/screenshots/security-overview.png`
- `docs/testing/screenshots/security-policy.png`
- `packages/db/drizzle/0005_security_foundation.sql`
- `packages/db/drizzle/meta/0005_snapshot.json`
- `packages/db/src/migration-target.test.ts`
- `packages/db/src/migration-target.ts`
- `packages/db/src/security.ts`
- `packages/provider-core/src/dependency-report.test.ts`
- `packages/provider-core/src/dependency-report.ts`
- `packages/provider-core/src/security.ts`
- `packages/providers-mock/src/security.test.ts`
- `packages/providers-mock/src/security.ts`
- `packages/shared/src/security.ts`

### Modified

- `.github/workflows/ci.yml`
- `README.md`
- `apps/api/src/app.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/components/ConsoleShell.tsx`
- `apps/worker/package.json`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/IMPLEMENTATION_PLAN.md`
- `docs/SETUP.md`
- `package.json`
- `packages/db/drizzle/meta/_journal.json`
- `packages/db/src/db.test.ts`
- `packages/db/src/index.ts`
- `packages/db/src/migrate.ts`
- `packages/db/src/monitoring.ts`
- `packages/db/src/schema.ts`
- `packages/provider-core/src/index.ts`
- `packages/provider-core/src/types.ts`
- `packages/providers-mock/src/index.ts`
- `packages/shared/src/index.ts`
- `packages/shared/src/rbac.ts`
