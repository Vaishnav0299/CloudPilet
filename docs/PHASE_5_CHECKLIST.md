# Phase 5 checklist

## Stabilization

- [x] Inspect branch, remote history, previous reports, provider gaps and both CI jobs. Preserve a clean rollback point.
- [x] Inspect the existing vault without exporting secrets. Verify TLS, role separation, restart, persistence, denial cases and controlled unseal in a separate test stack.
- [x] Audit hosted schema read-only. Verify clean installation, incremental upgrades, repeatability, backup and restore on disposable PostgreSQL.
- [x] Measure database setup and isolate the Cloudflare fixture. Verify lint, type checks, builds and existing unit and integration tests.
- [x] Verify all existing browser flows through a matched test API and explicit local service targets.

## Initial observability

- [x] Model normalized series, target identity, health, sample freshness and collection states. Register only deterministic mock monitoring.
- [x] Add a scoped migration and verify clean and incremental installs without changing prior SQL.
- [x] Process scheduled and manual work with durable claims, recovery, timeouts and ID-only deliveries.
- [x] Restrict authorized uptime checks, validate destinations and verify denial, recovery and latency behavior.
- [x] Protect workspace queries and configuration, evaluate alert transitions, reuse audit and in-app delivery, and support maintenance windows.
- [x] Limit internal metrics and expose aggregate telemetry to an optional private Prometheus profile.
- [x] Extend the console, verify browser evidence, run all regressions and document operation, resource measurements and rollback.

## Release gates

- [x] Rebind the authorized original vault, preserve Raft and keys, verify unseal and existing runtime policies.
- [ ] Run pull-request CI for the new changes. The reviewed main commit passed both jobs.
- [ ] Review hosted deployment separately, including backup, connection mode, pending migrations and the missing operations AppRole. No hosted upgrade was performed.
- [ ] Obtain separate approval before any external destination or cloud acceptance test.

See [local test evidence](testing/PHASE_5_REPORT.md), [readiness](testing/PHASE_4_1_READINESS.md) and [prior backlog](IMPLEMENTATION_PLAN.md#unfinished-work-at-the-phase-5-boundary).
