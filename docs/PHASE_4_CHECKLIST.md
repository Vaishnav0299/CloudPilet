# Phase 4 foundation checklist

## Audit and baseline

- [x] Preserve all 156 tracked and untracked source files in ignored `build/phase4-base`. Every copied file passed a SHA-256 comparison. The original Git revision `3627601` omits the Phase 3 changes. Subsequent commit `6d197b6` matches all 156 files after normalizing line endings. Secrets, local state, caches and dependencies are excluded.
- [x] Inspect Better Auth sessions, four fixed workspace roles, Hono permission middleware, audit redaction, Drizzle foreign keys, the three prior migrations, provider registry and independent BullMQ consumers.
- [x] Confirm that Phase 1 supplies inventory, authentication and workspace separation. Phase 2 has mock and read-only Cloudflare inventory with fixture coverage. Other adapters remain disabled. Phase 3 has mock operations, policy and approval checks. No real management provider has passed acceptance.
- [x] Check existing local service health. PostgreSQL, Redis and development OpenBao are healthy. The original hardened container is restarting. Leave that installation unchanged. Apply 0000–0002 and verify three isolated TLS AppRoles, sealed restart, persistence and denied writes in disposable services.
- [x] Run the pre-change workspace and browser suites.

## Immediate milestone

- [x] Model billing separately from management and discovery. Add an optional, typed, paginated adapter with a credential-free deterministic mock source.
- [x] Distinguish billed, effective and list cost, source currency, charge and billing periods, signed adjustments, estimates, usage, missing data and rates. Preserve decimal precision.
- [x] Add workspace-bound schema and additive migration. Test fresh installation, upgrade, repeat migration and cross-workspace constraints.
- [x] Map multiple infrastructure accounts to one payer. Reject overlapping assignments and duplicate source identities. Keep financial history independent of connection deletion.
- [x] Synchronize initial history and recent revisions through a dedicated queue. Exercise leases, pagination, timeouts, retries, partial runs, recovery and credential-version changes.
- [x] Enforce financial RBAC, audit sensitive changes and verify account scope on server reads and writes. Keep secrets out of requests, responses, queues and storage.
- [x] Build overview, Cost Explorer, account management, budgets and in-app alerts in the existing console. Expose unsupported modules explicitly with no fabricated results.
- [x] Test scoped and monthly budgets, custom periods, historical currency conversion, missing rates, alert deduplication, revisions and delayed data. No infrastructure actions.
- [x] Verify regressions, production builds, browser evidence and operational instructions. Record known limits and recovery steps in the [report](testing/PHASE_4_REPORT.md).

## Later milestones

Review mock acceptance before AWS, DigitalOcean and Cloudflare in sequence. Defer other providers, forecasting, allocation rules, imports, exports, recommendations and external delivery. No paid queries, live cloud access, external notifications or infrastructure changes.
