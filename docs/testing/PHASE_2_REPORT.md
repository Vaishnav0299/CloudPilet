# CloudPilot Phase 2A & 2B Verification Report

## Scope Covered

- **Phase 2A (Foundation Hardening)**: ESLint + monorepo linting, GitHub Actions CI, persistent Raft + TLS OpenBao deployment (`docker-compose.secure.yml`), AppRole runtime authentication, least-privilege API vs read-only Worker policies, root-token prohibition, Raft snapshot backup/recovery, string/header credential redaction, and strict blocking of real provider onboarding on insecure/dev secret stores.
- **Phase 2B (Cloudflare Read-Only Provider)**: `@cloudpilot/providers-cloudflare` adapter for read-only discovery across account metadata, Zones, DNS records, Workers scripts, Pages projects, and R2 buckets; additive Drizzle schema migration (`0001_lovely_makkari.sql`); scope-level partial sync reconciliation; credential-rotation and concurrent-run race prevention; configurable periodic worker scheduler; and Cloud Accounts + Resource Inventory UI updates.

## Automated Mock-Based Verification Results

All checks below executed and passed after final code edits using mocked provider HTTP transports, PGlite / local Docker PostgreSQL (`127.0.0.1:5433`), Redis 7 (`127.0.0.1:6379`), OpenBao 2.1 (`127.0.0.1:8200` dev and `https://127.0.0.1:8202` hardened TLS):

| Check / Suite | Scope | Result |
| --- | --- | --- |
| ESLint (`eslint . --max-warnings 0`) | Full monorepo TS/TSX/JS/MJS | Passed (0 errors, 0 warnings) |
| Typechecks (`tsc --noEmit` & `tsc -b --noEmit`) | All 9 workspace packages & apps | Passed |
| Production Builds (`tsc`, `vite build`) | All 9 workspace packages & apps | Passed |
| `@cloudpilot/shared` Vitest | RBAC, recursive/Bearer/Vault redaction, strict job payload schema, cursors | 4 / 4 passed |
| `@cloudpilot/secrets` Vitest | SecretRef safety, InMemory block on real providers, OpenBao KV v2, AppRole TLS, root-token rejection, 403 mapping | 6 / 6 passed |
| `@cloudpilot/provider-core` Vitest | ProviderRegistry, retry backoff + jitter, scope reconciliation | 3 / 3 passed |
| `@cloudpilot/providers-mock` Vitest | Mock credentials, multi-account isolation, pagination, retry/permission errors | 4 / 4 passed |
| `@cloudpilot/providers-cloudflare` Vitest (mocked transport) | User/account tokens, account access check, expired/401/403/wrong account, multi-page Zones/DNS/Pages (`per_page=10`), R2 cursor pagination, HTTP 429 `Retry-After`, 5xx, timeout, malformed JSON, dedup, identity stability on token rotation, cross-account isolation, partial failure without false deletion, per-account concurrency ceiling, secret redaction | 8 / 8 passed |
| `@cloudpilot/db` Vitest | Drizzle schema & additive SQL migrations (`0000` + `0001`) on PGlite | 1 / 1 passed |
| `@cloudpilot/api` Vitest | Auth, tenant isolation, RBAC, idempotency, real-provider 503 gate on dev/memory OpenBao, Cloudflare onboard/validate/rotate/filter/disconnect | 2 / 2 passed |
| `@cloudpilot/worker` Vitest | Mock discovery/reconciliation, auth/permission mapping, Cloudflare per-scope partial sync, rotation version invalidation, concurrent sync lock, periodic scheduler | 3 / 3 passed |
| `@cloudpilot/web` Vitest | UI states, PartialSyncBanner, console shell navigation/theme, Cloudflare onboarding form & scope overview | 3 / 3 passed |
| Playwright E2E (`console.spec.ts`) | Test 1: live Phase 1 regression against local Docker stack; Test 2: mocked Cloudflare onboarding, scope pills, overview modal, inventory filters, partial banner, reconnect rotation, zero credential leakage | 2 / 2 passed (25.9s) |

## Live Hardened OpenBao Container Verification

Verified directly against local Docker container `cloudpilot-openbao-secure` (`https://127.0.0.1:8202`, TLS 1.2+, Raft storage):
- API AppRole login and KV v2 write/read/delete over verified custom CA TLS (`getRealProviderReadiness().ready === true`).
- Worker AppRole KV v2 read succeeds; Worker KV v2 write (`putSecret`) and metadata delete (`deleteSecret`) denied with HTTP `403 SECRET_PERMISSION_DENIED`.
- Arbitrary invalid token denied with HTTP `403`.
- Attempting runtime configuration with the OpenBao root token rejected by `OpenBaoSecretStore.assertRuntimePolicy()`.
- Restarting `cloudpilot-openbao-secure` transitions vault to `sealed`; running `infra/openbao/scripts/unseal.mjs` restores active state and confirms previously written KV secrets persist intact.
- Encrypted Raft snapshot creation (`infra/openbao/scripts/backup.mjs`) succeeded (`28255 bytes`).
- Booting `apps/api/dist/index.js` with `infra/openbao/secrets/api.env` returned `GET /health` HTTP `200`: `{"status":"ok","dependencies":{"postgres":"ok","secrets":"ok","secretsMode":"hardened","secretsTls":true,"redisQueue":"ok"}}`.

## Live Cloudflare API Verification Status

- **Not executed** in automated or manual verification during this phase because no live user-supplied Cloudflare API credentials were provided (all Cloudflare adapter, API, worker, and UI checks ran against mocked Cloudflare API v4 HTTP transports per Phase 2 safety guidelines).

## Known Limitations & Operational Notes

- **Cloudflare API token permission prerequisites**: Tokens without `Account Settings:Read` fail initial account access verification (`GET /accounts/{account_id}`). Tokens without individual service scopes (for example `DNS:Read`) connect cleanly and report partial scope restrictions rather than failing onboarding.
- **Manual OpenBao unseal on host restart**: Hardened OpenBao uses Shamir unseal keys (`3` shares / `2` threshold) rather than cloud KMS auto-unseal, requiring `node infra/openbao/scripts/unseal.mjs` after container or Docker daemon restarts.
- **No billing or mutation operations**: Cloudflare Workers source code, Pages `env_vars`, R2 object contents, billing metrics, and resource mutations remain explicitly unimplemented/excluded in Phase 2.
