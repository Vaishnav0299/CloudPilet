# Phase 3 management foundation

## Baseline audit

- [x] Inventory 134 source and documentation files in the checkout and preserve the uncommitted Phase 2 work. The verified source checkpoint is in ignored `build/phase3-base` at Git base `0cfa12fe407432a8f6d1750c1dc0bc82d44290c3`. It excludes credentials, dependencies and runtime state. All 134 source files also match the subsequent Git checkpoint `3627601`.
- [x] Trace Better Auth and the four fixed membership roles. No custom roles are registered. Existing API validation and audit helpers can be reused. The existing idempotency cache alone cannot arbitrate concurrent requests.
- [x] Review the provider contract, worker claims, discovery reconciliation, two migrations and OpenBao policies. Mock Cloud simulates six resources. Cloudflare has fixture coverage only. All other provider descriptors are disabled. No real adapter is eligible for management.
- [x] Confirm two migrations in disposable PostgreSQL 17. Existing loopback PostgreSQL, Redis and dev OpenBao are healthy. The existing TLS container references the old checkout directory. Fresh isolated TLS bootstrap, role denial and restart tests passed.
- [x] Record the baseline before application edits. All 36 tasks and both browser tests passed.

## Immediate acceptance checklist

- [x] Register typed provider actions with safe parameters, current-state validation, immutable previews, warnings, dependencies, risk classifications and verified outcomes.
- [x] Add workspace-scoped keys and operation, execution, approval, policy, dependency, snapshot, protection, access, lock and outbox tables. Exercise upgrade and repeat migration.
- [x] Keep inventory credentials separate. Require TLS, dedicated AppRoles and a short-lived, scoped, identity-bound management secret. Audit enablement, rotation, expiry, revocation and disconnect.
- [x] Evaluate role, account, provider, resource, environment, UTC window, protection, confirmation and cost restrictions at submission and execution. Bind decisions to the exact preview, credentials and approver. Require fresh sign-in for high-risk solo approval.
- [x] Add workspace-scoped endpoints for previews, requests, access, policy, approvals, queued cancellation, details, events, history and reconciliation. Reject all live, destructive and provisioning operations.
- [x] Implement a dedicated worker with transactional publication, bounded delivery retries, account serialization, locks, verification, ambiguous outcomes, read-only reconciliation and interrupted-run recovery.
- [x] Simulate compute lifecycle, resize, snapshots and DNS. Test create and delete only in adapter isolation. Exercise permission failures, stale state, rate limits, timeouts, unknown results, duplicates and interruptions.
- [x] Extend navigation, resource details, review dialogs, management access, protections, policies, operations filters, approval inbox and polling within the existing design.
- [x] Run full regressions, security tests and browser workflows on temporary services. Record evidence, commands, failure recovery and known limits.

See the [test report](testing/PHASE_3_REPORT.md) for the limits of the verification.

## Deferred gates

Cloudflare DNS requires independent acceptance and explicit approval for any live test. AWS and DigitalOcean need Phase 2 inventory acceptance. Other provider changes, destructive actions and provisioning remain disabled.
