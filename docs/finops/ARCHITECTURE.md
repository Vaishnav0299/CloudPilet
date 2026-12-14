# FinOps architecture

CloudPilot imports a provider statement once for each billing account. Infrastructure mappings supply context only. Neither background discovery nor resource operations can create financial records. The console queries a workspace-scoped PostgreSQL ledger through Hono. Loading a chart makes no billing provider requests.

## Components

- Shared Zod schemas validate currency, date ranges, charge lines, jobs, scope and thresholds. Provider core exposes an optional billing contract. Capabilities come from implemented methods. See [provider coverage](PROVIDER_CAPABILITIES.md).
- The API checks Better Auth membership and financial permissions. Owners and admins can manage mock payers, mappings, rates, budgets and shared alert state. Operators can inspect costs. Viewers have no financial access. Invoice, import, export and optimization permissions are distinct and their routes are disabled.
- Billing writes use the existing workspace transaction lock. Account creation and run creation commit together. Only one queued or running job is allowed per payer. Repeated sync requests return the active ID.
- The separate `pnpm billing` process scans PostgreSQL every three seconds. It republishes queued runs with the run ID as the BullMQ job ID. Redis receives only workspace, billing account and run IDs. The worker consumes `billing-sync`, independently of inventory and operation workers.
- The API and worker use the trusted server database connection. New tables have RLS enabled without client policies. Keep them unavailable to browser database roles. The local setup uses the migration owner. A restricted deployment needs reviewed server privileges and policies before rollout. Hono membership checks and composite keys enforce workspace scope for server queries.

## Synchronization and recovery

The first mock import includes the previous two calendar months and the current month through today UTC. Subsequent requests refresh the previous and current months, extending the window back to an earlier missing checkpoint if necessary. The default schedule is every 24 hours, configurable from 12 to 24 hours per account. Manual sync is available on Billing Accounts.

A worker takes a claim, verifies the payer and source version, and requests seven-day mock pages. Calls have a five-second timeout, three attempts for retryable errors, exponential backoff, jitter and support for Retry-After. A run accepts at most 100 pages of up to 500 items. The enabled adapter uses ascending UTC day cursors. Real providers require their own cursor and completeness checks.

The worker commits each staged page and cursor together. A claim older than 90 seconds is recoverable. The scanner permits three claims and then records failure or partial progress. Changed source versions supersede unfinished work. Validation, permission or response failures leave the prior published revision intact. Check **Billing Accounts** for the run status and retry with **Sync now** after correcting the cause.

Final publication requires rows for every expected mock day. A transaction advances the daily revision pointers, account coverage and budget evaluations together. Previously imported versions stay in PostgreSQL. Neither failed requests nor mapping changes remove them. A new run supersedes an old day only after the complete replacement validates. Real zero-usage days will require explicit provider coverage evidence.

## API

Prefix paths with `/api/workspaces/:workspaceId/finops`. POST uses JSON with an authenticated session and trusted browser origin. Financial responses disable HTTP caching.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/accounts` | Payers, mapping IDs, freshness, coverage, reporting currency, eligible infrastructure and mock capabilities |
| POST | `/accounts` | Mock provider, payer, currency, optional accountIds and refreshHours. Returns 202 with id and runId |
| POST | `/accounts/:id/mappings` | Replace accountIds and refreshHours for a payer |
| POST | `/accounts/:id/sync` | Empty object. Returns 202 with runId |
| GET | `/runs` | Latest 50 attempts, optionally filtered by account |
| GET | `/costs` | [Filters and result semantics](BILLING_MODEL.md) |
| POST | `/settings` | Set workspace reporting currency |
| GET, POST | `/rates` | Latest 100 rates or add one dated source, target, rate and provenance |
| GET, POST | `/budgets` | Current evaluations, unread count and up to 100 alerts with unread first or [create budget](BUDGET_ENGINE.md) |
| GET | `/budgets/:id/history` | Latest 100 evaluations for a workspace budget |
| POST | `/alerts/:id/read` | Mark one workspace alert read |

See the [shared contracts](../../packages/shared/src/finops.ts) and [test report](../testing/PHASE_4_REPORT.md).
