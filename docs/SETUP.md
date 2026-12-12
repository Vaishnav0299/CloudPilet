# CloudPilot Setup Guide

## Prerequisites

- Node.js `>= 22.0.0` (verified on `v24.12.0`)
- pnpm `>= 9.0.0`
- Docker Desktop with `docker-compose`
- OpenSSL CLI (`openssl` in PATH or Git for Windows `openssl.exe`) for TLS certificate generation

## 1. Environment Configuration

Copy the template at the repository root:

```powershell
Copy-Item .env.example .env
```

Infrastructure ports bind strictly to `127.0.0.1`. PostgreSQL defaults to host port `5433` (`POSTGRES_PORT=5433`) to avoid Windows local port `5432` conflicts.

## 2. Mode A: Mock Development Infrastructure

Start PostgreSQL, Redis, and dev-mode OpenBao (restricted to Mock Cloud testing):

```powershell
docker-compose up -d
docker-compose ps
```

Install workspace dependencies and apply Drizzle migrations:

```powershell
pnpm install
pnpm db:migrate
```

Verify dev OpenBao health:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8200/v1/sys/health
```

## 3. Mode B: Hardened OpenBao Infrastructure (Required for Cloudflare)

Cloudflare onboarding is blocked by default when running against dev-mode OpenBao (`OPENBAO_SECURITY_MODE=dev`) or `InMemorySecretStore`. To enable real cloud providers:

1. Bootstrap persistent Raft + TLS OpenBao (`127.0.0.1:8202`) and AppRole credentials:

```powershell
node infra/openbao/scripts/bootstrap.mjs
```

This generates local TLS certificates into `infra/openbao/certs/`, initializes OpenBao (`3` shares / `2` threshold) into gitignored `infra/openbao/secrets/init.json`, unseals the vault, installs `cloudpilot-api` and `cloudpilot-worker` policies, and writes non-root AppRole credentials to `infra/openbao/secrets/api.env` and `infra/openbao/secrets/worker.env`.

2. Verify hardening posture, unauthorized Worker write/delete denial, and restart persistence:

```powershell
node infra/openbao/scripts/verify-hardening.mjs
```

3. Configure separate runtime OpenBao variables in the API and Worker processes (never put the root token in runtime `.env`):

- API shell: set `OPENBAO_ADDR`, `OPENBAO_SECURITY_MODE=hardened`, `OPENBAO_CACERT`, `OPENBAO_ROLE_ID`, and `OPENBAO_SECRET_ID` from `infra/openbao/secrets/api.env` (and clear `OPENBAO_TOKEN`).
- Worker shell: set the corresponding variables from `infra/openbao/secrets/worker.env`.

See [OpenBao Hardening Guide](security/OPENBAO_HARDENING.md) for unsealing after reboots and backup/restore commands.

## 4. Verification Commands

```powershell
pnpm lint
pnpm check-types
pnpm build
pnpm test
```

## 5. Run Services Locally

```powershell
pnpm dev
```

Default endpoints:
- Web Console: `http://127.0.0.1:5173`
- API Server: `http://127.0.0.1:3001` (`GET /health` reports Postgres, OpenBao security mode/TLS, and Redis readiness)
- Dev OpenBao (mock testing): `http://127.0.0.1:8200`
- Hardened OpenBao (TLS + Raft): `https://127.0.0.1:8202`
