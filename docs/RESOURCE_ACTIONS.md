# Resource actions and recovery

## Capability matrix

Only Mock Cloud registers management actions. The engine also checks an explicit mock-only acceptance gate. A new inventory adapter cannot gain write access by registering a descriptor.

| Provider or resource | Available now | Restrictions |
| --- | --- | --- |
| Mock compute | Start a stopped server, stop or restart an active server, resize and simulate a snapshot | Sizes are small, medium and large. Stop and resize are high risk. Restart may interrupt service. |
| Mock database | Simulate a snapshot | The simulation records an observation. It provides no restore or recovery guarantee. |
| Mock DNS zone | Simulate changing the IPv4 address of a mock A record | Active zones only. High risk. No public DNS change. |
| Mock creation and deletion | Adapter unit tests only | Excluded from capability lists and rejected by the engine. |
| Cloudflare | [Read-only inventory](providers/CLOUDFLARE.md) | No management token, DNS write or other mutation. |
| Supabase, AWS, DigitalOcean, Vercel, Azure, Google Cloud, Oracle Cloud and Hetzner | Disabled | [Inventory acceptance](IMPLEMENTATION_PLAN.md) is pending. No management permissions requested. |

## Roles and grants

CloudPilot uses the existing owner, admin, operator and viewer roles. No custom roles are registered. Unrecognized roles fail the membership check.

| Role | Management permissions |
| --- | --- |
| Viewer | Inspect actions, protections, summarized grant state, operations and events. |
| Operator | Viewer rights plus previews, requests, cancellation of their pending work and read-only outcome reconciliation. |
| Admin | Operator rights plus credential lifecycle, resource protections, approval decisions and cancellation of other pending work. |
| Owner | Admin rights plus workspace policy changes. |

The simulator needs a synthetic `inventory:read` credential and a separate synthetic `mock:operate` grant. No real cloud permissions are required. **Management access → Enable access** validates the inventory account first. The mock adapter issues a random, one-hour grant bound to the workspace, connection ID, external account ID, version and expiry. No management token goes to the browser. Connect and sync the account first.

- **Rotate** replaces the management credential and advances its version. Changing the inventory credential version also makes the old management grant unusable.
- **Disable** advances the version and blocks new executions even if the vault is temporarily unavailable. The stored value remains until revoked or replaced.
- **Revoke** purges the credential from KV and disables access. Credential changes invalidate queued and pending approvals. A claimed operation rechecks its grant before dispatch.
- **Disconnect** requires any locked work to be resolved first. Existing connection deletion cascades to its workspace inventory and related operation records. The workspace audit trail remains. Do not disconnect to clear an uncertain outcome.

The API uses `cloudpilot-api`, inventory uses `cloudpilot-worker` and operations use `cloudpilot-operations`. The API can create or replace management credentials and purge their metadata. Only the operations role can read the management path. Inventory and operations workers cannot write either credential. See [OpenBao setup and policy details](security/OPENBAO_HARDENING.md). Development mode cannot execute simulations.

## Requests and approvals

Begin at **Compute → Inspect** or another supported resource. The API resolves the resource, connection and membership from the workspace. The provider declares supported states and accepted fields. The policy checks grant expiry, inventory version, production classification, workspace and resource restrictions, dependencies, maintenance window and account health. A resource last seen more than 15 minutes ago needs a fresh sync. For the simulated API server, the parent network must exist and be active.

A preview is read-only. Inspect current and proposed values, risk, downtime, cost and the approval requirement. Confirmations for start, resize and snapshots acknowledge potential real-world costs. The simulator does not estimate prices or generate charges. The SHA-256 fingerprint includes the requester, resource state, connection identity, parameters, both credential versions, policy and protection revisions, dependencies and the proposed action. A changed fingerprint requires a new preview.

The API checks membership and the current preview again at submission. Each request needs an `Idempotency-Key`. Reuse it with the same request body to recover the original operation ID after a lost response. Use a new key for a different action. The database unique constraint also guards simultaneous submissions.

**Policies** is owner-editable. Select blocked accounts, providers and action types, an approval threshold, expiry from 1 to 60 minutes, and the UTC maintenance window. Start is inclusive and end is exclusive. The default is 00–24 UTC. An earlier end hour wraps past midnight. The default deadline is 15 minutes from submission and applies to queued work as well. Resource protections allow stricter approval or a complete lock. Production classification from the provider takes precedence. Production operations are locked by default. Unlocking them still requires high-risk approval. Deletion protection cannot be switched off.

Use **Approval requests → Review** to confirm the exact proposal. Multi-user workspaces require a different owner or admin for any approval. An owner with no other members must explicitly approve high-risk work after signing in within five minutes. After a stale session, sign out and back in. No password enters an operation. A role downgrade, expired approval, altered parameter, changed policy or rotated grant blocks execution. Approvals cannot be edited or transferred to a replacement request. These checks follow the [OWASP transaction authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).

## Lifecycle and delivery

```text
requested → validating → awaiting_approval → approved → queued
                       ↘ queued
queued → running → verifying → succeeded
awaiting_approval → rejected, expired or cancelled
queued → cancelled or expired
running or verifying → failed or unknown
unknown → verifying → succeeded, failed or unknown
```

PostgreSQL owns operation state. The API writes transitions, audit entries, account/resource locks and outbox records in transactions. The operation worker publishes only workspace and operation IDs to `resource-operations`. The inventory queue remains `cloud-sync`. A row stays in the outbox until a claim is accepted. A lost Redis acknowledgment is safe to redeliver. Unique locks limit each account and each resource to one outstanding operation. Workspace row locks serialize management decisions. See [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html) and [idempotent BullMQ jobs](https://docs.bullmq.io/patterns/idempotent-jobs).

Before execution the worker verifies the job, request, access, credential path and identity, role, current configuration, dependencies, cost acknowledgment, fingerprint and approval. The mock adapter uses the operation ID as its receipt ID. Calls have a five-second deadline. Explicit rate-limit refusal can retry up to three total attempts using backoff, jitter and Retry-After. An ambiguous response never triggers a second mutation. The mock receipt is committed independently of the subsequent verification step. Read-back must match both the operation ID and the complete proposed configuration before updating inventory and reporting success.

## Workspace API

Prefix each route with `/api/workspaces/:workspaceId/management`. Use the authenticated session, JSON content type and a trusted origin. See [shared schemas](../packages/shared/src/operations.ts) for the exact fields. Preview and submission accept the resource ID, action and typed parameters. Submission also includes the preview fingerprint, explicit confirmation and any required cost acknowledgment.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/resources/:resourceId/actions` | Eligible actions, protections, dependencies and recent operations |
| POST | `/preview` | Policy and configuration comparison |
| POST | `/operations` | Create or replay a request. Returns HTTP 202 and `operationId`. |
| GET | `/operations` | History filtered by `provider`, `accountId` and `resourceId`. Date filtering is local to the console. |
| GET | `/operations/:id`, `/operations/:id/events` | Current state, transitions and attempt results |
| POST | `/operations/:id/approve`, `/operations/:id/reject` | Confirm the exact fingerprint. Queueing returns 202. |
| POST | `/operations/:id/cancel` | Cancel queued or awaiting-approval work only |
| POST | `/operations/:id/reconcile` | Schedule receipt verification only. Returns 202. |
| GET, POST | `/policy` | Read or replace workspace policy |
| GET | `/protections`, `/access` | Resource overrides and management grant summaries |
| POST | `/protections/:resourceId` | Classify, protect or require approval |
| POST | `/access/:accountId` | Enable, rotate, disable or revoke with `expectedVersion` |
| GET | `/provisioning-options` | Disabled, empty options |

## Failure recovery

1. **Queued for too long** — check `pnpm operations`, Redis, TLS and the three service roles. Unclaimed outbox rows are eligible for another publication after 30 seconds. Five failed publications mark the outbox record dead and produce `DELIVERY_EXHAUSTED`. Inspect events before making a fresh request.
2. **Worker interruption** — running or verifying claims older than 90 seconds become unknown. The lock is retained. BullMQ redelivery cannot reclaim the mutation. See [stalled jobs](https://docs.bullmq.io/guide/workers/stalled-jobs).
3. **Unknown** — open **Operations history → Review → Reconcile outcome**. This reads the mock receipt. A verified match updates inventory. No committed mock receipt means no simulated effect and a failed outcome. A conflicting receipt remains unknown. Stop and investigate mismatches. Do not remove locks or replay the mutation manually.
4. **Stale or denied** — check membership, maintenance hours, protection, account status, grant expiry and the latest sync. Resolve the cause, then generate a new preview.
5. **Vault interruption** — disable access, restore the original vault, verify the three roles and issue a fresh grant. PostgreSQL and OpenBao have independent commits. A mismatched grant fails closed. Inspect any orphaned KV entry with an authorized operator.
6. **Shutdown** — stop new requests, drain the operation queue and allow running work to reach a definitive state. Cancelling a queued request cannot cancel a provider call already in progress. See [code rollback](testing/PHASE_3_REPORT.md#rollback).
