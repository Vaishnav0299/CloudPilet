# CloudPilot Implementation Plan

## Phase 1: Foundation and Mock Provider (Completed)

- Monorepo initialized with pnpm workspaces and Turborepo across `apps/*` and `packages/*`.
- PostgreSQL 17 (host port `5433`), Redis 7, and OpenBao 2.1 (`-dev` mode) provisioned via `docker-compose.yml`.
- Authentication & workspace multi-tenancy implemented using Better Auth + Drizzle ORM + backend-enforced RBAC + immutable audit logging + idempotency keys.
- `ProviderRegistry`, `CloudProviderAdapter`, `MockCloudProvider`, `OpenBaoSecretStore`, and BullMQ sync worker delivered with 20 Vitest tests and 1 full-stack Playwright E2E test.

## Phase 2A: Foundation Hardening (Completed)

- Verified Phase 1 baseline checks across builds, Vitest tests, Docker health checks, `/health` dependencies, and Playwright E2E.
- Added ESLint v9 flat config (`eslint.config.mjs`), workspace `lint` scripts, and GitHub Actions CI (`.github/workflows/ci.yml`) covering linting, typechecking, builds, automated tests, and E2E smoke.
- Preserved dev OpenBao (`docker-compose.yml`) strictly for mock testing and added a separate persistent Raft + TLS OpenBao deployment (`docker-compose.secure.yml`, `infra/openbao/config/openbao.hcl`).
- Implemented least-privilege ACL policies (`cloudpilot-api` and read-only `cloudpilot-worker`), AppRole authentication (`OPENBAO_ROLE_ID` + `OPENBAO_SECRET_ID`), TLS custom CA transport, runtime root-token prohibition (`/v1/auth/token/lookup-self`), unseal/backup/recovery scripts, and restart persistence verification.
- Upgraded `redactSensitive` / `redactString` across errors, logs, queue schemas, and API responses, and disabled real provider onboarding whenever hardened TLS + non-root OpenBao is unavailable.

## Phase 2B: Cloudflare Read-Only Provider (Completed)

- Built `packages/providers-cloudflare` (`@cloudpilot/providers-cloudflare`) implementing `CloudProviderAdapter` using official Cloudflare API v4 (`https://api.cloudflare.com/client/v4`).
- Supported user-owned (`GET /user/tokens/verify`) and account-owned (`GET /accounts/{account_id}/tokens/verify`) Bearer tokens alongside account access verification (`GET /accounts/{account_id}`), rejecting Global API Keys and write scopes.
- Implemented read-only discovery with explicit field allowlists, pagination (`page` & R2 `cursor`, Pages `per_page=10`), `Retry-After` backoff with jitter, per-account concurrency limits, timeouts, malformed response handling, and secret-free structured error mapping for Zones, DNS records (preserving zone parent links), Workers scripts, Pages projects, and R2 buckets.
- Generated additive Drizzle migration (`packages/db/drizzle/0001_lovely_makkari.sql`) adding `credential_version`, `scope_statuses`, `provider_resource_type`, `parent_external_id`, `scope_key`, and `service_results` without altering `0000_broken_jack_power.sql` or resetting data.
- Implemented scope-safe deletion reconciliation, concurrent sync locking, credential-rotation invalidation, and configurable periodic sync scanning in `apps/worker`.
- Extended `apps/web` onboarding, account resource overview, service scope status indicators, partial-sync banners, and resource inventory provider/type filters without disturbing Phase 1 UX.

## Subsequent Phases (Out of Scope for Phase 2)

- Phase 3: Supabase read-only adapter (projects, databases, storage buckets).
- Phase 4: AWS, DigitalOcean, Azure, and GCP read-only adapters plus normalized cost/billing ingestion and explicit approval-gated operational workflows.
