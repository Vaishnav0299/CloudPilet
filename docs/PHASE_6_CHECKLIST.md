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
- [ ] Obtain separate review of hosted database state, original vault backup and operations role, new CI and any future live adapter. No live assessments are authorized.
