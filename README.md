# CloudPilot

Self-hosted, workspace-isolated multi-cloud management control plane.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Console Design System](docs/DESIGN.md)
- [Setup Guide](docs/SETUP.md)
- [OpenBao Hardening, Backup & Recovery](docs/security/OPENBAO_HARDENING.md)
- [Cloudflare Provider Integration](docs/providers/CLOUDFLARE.md)
- [Phase 2 Verification Report](docs/testing/PHASE_2_REPORT.md)

## Stack

- **Web**: React, Vite, TypeScript, Tailwind CSS v4, shadcn/ui primitives, TanStack Query
- **API**: Hono, Node.js, Better Auth, Zod, Drizzle ORM
- **Worker**: BullMQ, Redis (`ioredis`)
- **Database**: PostgreSQL 17
- **Secrets**: OpenBao KV v2 (dev mode for Mock Cloud testing; hardened TLS + Raft + AppRole for real providers)
- **Monorepo**: pnpm workspaces, Turborepo, ESLint v9 flat config
- **Testing & CI**: Vitest, Playwright, and GitHub Actions

## Quick Start (Development / Mock Testing)

```powershell
Copy-Item .env.example .env
docker-compose up -d
pnpm install
pnpm db:migrate
pnpm dev
```

## Hardened OpenBao Setup (Required for Real Cloud Providers)

```powershell
node infra/openbao/scripts/bootstrap.mjs
node infra/openbao/scripts/verify-hardening.mjs
```

See [Setup Guide](docs/SETUP.md) and [OpenBao Hardening](docs/security/OPENBAO_HARDENING.md) for runtime AppRole configuration, unseal procedures, and backup/restore instructions.
