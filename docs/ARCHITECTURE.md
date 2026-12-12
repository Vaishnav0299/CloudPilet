# CloudPilot Architecture

CloudPilot is a self-hosted, multi-tenant cloud infrastructure control plane structured as a modular monolith paired with independent background workers.

## System Topology

```mermaid
flowchart LR
  Web["apps/web (React + Vite + TanStack Query)"] -->|HTTP / Cookies| Api["apps/api (Hono + Better Auth + Zod)"]
  Api -->|Drizzle ORM| Pg[("PostgreSQL 17")]
  Api -->|TLS KV v2 + AppRole| Bao[("OpenBao (Raft + TLS)")]
  Api -->|Enqueue job IDs only| Redis[("Redis 7 + BullMQ")]
  Worker["apps/worker (BullMQ Worker + Scheduler)"] -->|Consume job| Redis
  Worker -->|Read secretRef / scoped reconcile| Pg
  Worker -->|Read-only AppRole token| Bao
  Worker -->|CloudProviderAdapter| MockAdapter["packages/providers-mock"]
  Worker -->|CloudProviderAdapter| CfAdapter["packages/providers-cloudflare (Read-Only API v4)"]
```

## Workspace Monorepo Layout

- `apps/web`: React 19, Vite, Tailwind CSS v4, shadcn/ui primitives, TanStack Query, and Better Auth React client.
- `apps/api`: Hono HTTP API running on Node.js (`@hono/node-server`), Better Auth authentication and workspace membership management, RBAC enforcement, hardened secret posture checks, audit logging, and BullMQ job enqueueing.
- `apps/worker`: Standalone BullMQ worker process executing synchronization jobs and configurable periodic scans outside HTTP request lifetimes.
- `packages/shared`: Cross-cutting Zod validation schemas, RBAC policy matrix, structured error definitions, strict queue job payload schema, pagination cursors, and recursive secret/string/header redaction utilities.
- `packages/db`: PostgreSQL schema, Drizzle ORM client, Better Auth tables, workspace/account/resource/sync/audit/idempotency tables, and additive SQL migrations (`0000_broken_jack_power.sql`, `0001_lovely_makkari.sql`).
- `packages/secrets`: `SecretStore` contract, `OpenBaoSecretStore` (KV v2 API with TLS CA verification, AppRole authentication, and runtime root-token prohibition), env config loader, opaque `SecretRef` URI parsing, and test-only `InMemorySecretStore`.
- `packages/provider-core`: Provider adapter contract (`CloudProviderAdapter`), `ProviderRegistry`, capability descriptors, scoped discovery types, normalized inventory model, rate-limited retry with backoff & jitter, and scope-aware reconciliation engine.
- `packages/providers-mock`: Deterministic read-only mock provider adapter for simulation and regression tests.
- `packages/providers-cloudflare`: Read-only Cloudflare API v4 adapter supporting user-owned and account-owned scoped tokens, per-service capability probing, offset & cursor pagination, per-account concurrency limits, `Retry-After` backoff, allowlisted metadata normalization, and secret redaction.

## Key Architectural Decisions

### 1. Workspace-Level Multi-Tenancy
Every domain table (`cloud_accounts`, `cloud_resources`, `sync_runs`, `audit_logs`, `idempotency_keys`) carries a mandatory `workspace_id` foreign key referencing `workspaces.id`. Every API query scopes filters by the verified `workspaceId` from authenticated session and database membership lookup.

### 2. Backend-Enforced RBAC
Roles inside a workspace follow four capability tiers:
- `owner`: full workspace control, member administration, account onboarding/rotation/disconnection, sync execution, audit logs.
- `admin`: cloud account onboarding, validation, credential rotation/reconnect, disconnection, member administration (excluding workspace deletion/owner transfer), sync execution, inventory & audit log reads.
- `operator`: trigger account sync and credential validation, inspect accounts, service scopes, resources, and sync runs.
- `viewer`: read-only resource inventory, account summaries, and sync status.

### 3. Secrets Isolation and Hardened OpenBao Enforcement
Plaintext provider credentials never enter PostgreSQL, API responses, server logs, queue job payloads, or browser storage:
1. API verifies that real providers (`requiresSecureSecretStore: true`, including `cloudflare`) can only be onboarded or reconnected when OpenBao is running in `hardened` TLS mode with non-root authentication (`AppRole` or non-root token verified via `/v1/auth/token/lookup-self`). Dev-mode OpenBao (`docker-compose.yml`) and test `InMemorySecretStore` remain restricted to mock testing and return `503 SECURE_SECRETS_REQUIRED` for real providers.
2. API validates credentials via the provider adapter (`validateCredentials`) and writes the credential payload to OpenBao KV v2 at `secret/data/workspaces/<workspaceId>/accounts/<accountId>`.
3. PostgreSQL stores only `secretRef` (`openbao://secret/workspaces/<workspaceId>/accounts/<accountId>`), capabilities, sanitized metadata, and `credentialVersion`.
4. BullMQ job payloads pass strict `.strict()` Zod schema validation containing only `{ syncRunId, workspaceId, cloudAccountId, correlationId, trigger, credentialVersion }`.
5. API (`cloudpilot-api` policy) holds write/read/delete access to `secret/data/workspaces/*`, while Worker (`cloudpilot-worker` policy) holds strictly read-only access to `secret/data/workspaces/*`.

### 4. Scoped Capability Detection, Partial Reconciliation & Race Prevention
- Cloudflare discovery isolates account/auth verification from individual service scopes (`zones`, `dns_records`, `workers`, `pages`, `r2_buckets`).
- Scopes classify states explicitly as `authorized`, `permission_denied`, `unsupported`, `temporarily_unavailable`, or `unknown`.
- Deletion reconciliation executes strictly within scopes that completed authorized discovery in that run (`completedScopes`). If `dns_records` or `r2_buckets` fail due to missing permissions or transient HTTP 5xx/429, existing records in those scopes remain preserved and marked stale without false deletion.
- Every credential rotation increments `cloud_accounts.credential_version`, cancels older queued sync runs (`SUPERSEDED_BY_ROTATION`), and guards worker commits against mid-sync rotations or concurrent active runs.
- Disconnecting an account purges the OpenBao secret and removes workspace account records; stale queued jobs abort before touching state.

### 5. Network Exposure Boundaries
- `docker-compose.yml` binds PostgreSQL (`127.0.0.1:5433`), Redis (`127.0.0.1:6379`), and dev OpenBao (`127.0.0.1:8200`) strictly to loopback on `cloudpilot_internal`.
- `docker-compose.secure.yml` binds persistent TLS-enabled Raft OpenBao (`127.0.0.1:8202` by default) strictly to loopback on an isolated Docker network (`cloudpilot_secure`).
