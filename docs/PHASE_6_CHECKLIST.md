# Phase 6 checklist

## Gate on main at 25545ac

- [x] Confirm local and GitHub HEAD, clean tree and both [Phase 5 jobs](https://github.com/Vaishnav0299/CloudPilot/actions/runs/49225171679). Copy and hash 219 tracked files into ignored build/phase6-base.
- [x] Review Phase 1 architecture and Phase 2–5 reports, tenant checks, redaction, audit, credential paths and runtime policies. No separate Phase 1 report is present.
- [x] Verify lint, types, build, 116 fresh Vitest cases and five browser flows with isolated PostgreSQL, Redis and TLS OpenBao. Verify non-root roles, denial, restart and persistence.
- [x] Document release dependencies and an unauthorized hosted migration during test setup. See the [incident record](testing/PHASE_6_REPORT.md#hosted-migration-incident).

## Security foundation

- [x] Implement deterministic metadata-only contracts, rules, scope and coverage.
- [x] Verify migration 0005 on fresh and upgraded disposable PostgreSQL, compare a restored dump, test restricted reads and preserve earlier migration files.
- [x] Verify scheduling, identity checks, findings, exception review, notifications and advisory proposals.
- [x] Exercise console and API isolation, run regression tests and record limitations.

## Acceptance review at 80a19e1

- [x] Verify a clean foundation checkout and both successful [foundation CI jobs](https://github.com/Vaishnav0299/CloudPilot/actions/runs/49281226223).
- [x] Recheck the disposable vault roles and persistence, migrate the isolated database twice and confirm no migration changes.
- [x] Pass all 36 uncached tasks, including 142 Vitest cases with constrained test parallelism.
- [x] Verify stale score suppression, incomplete discovery, independent scheduling and whole-run coverage across history pages.
- [x] Pass six guarded Playwright flows, refresh [browser evidence](testing/PHASE_6_REPORT.md#browser-evidence) and verify isolated restore counts, RLS denial and evidence markers.
- [ ] Obtain separate review of hosted database state, original vault backup and operations role, new CI and any future live adapter. No live assessments are authorized.
