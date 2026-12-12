# OpenBao Hardening, Operations, and Recovery Guide

This guide documents CloudPilot's hardened OpenBao deployment used whenever real provider credentials (such as Cloudflare scoped API tokens) are connected.

## Architecture Summary

| Component | Dev Mode (`docker-compose.yml`) | Hardened Mode (`docker-compose.secure.yml`) |
| --- | --- | --- |
| Storage | Ephemeral in-memory (`-dev`) | Persistent OpenBao Raft integrated storage (`cloudpilot_openbao_secure_data`) |
| Listener | Plain HTTP on `127.0.0.1:8200` | TLS 1.2+ HTTPS on `127.0.0.1:8202` (`/openbao/certs/server.crt`) |
| Initialization | Auto-initialized/unsealed dev root | Explicit `operator init` (3 key shares, 2 key threshold) + explicit unseal |
| Runtime Auth | Dev root token (mock testing only) | Separate AppRoles (`cloudpilot-api` and `cloudpilot-worker`); root token rejected at startup |
| Real Providers | Disabled (`503 SECURE_SECRETS_REQUIRED`) | Enabled once `/sys/health` unsealed, TLS active, and `lookup-self` confirms non-root |

## Least-Privilege Policies

Policies are stored in version control and uploaded to OpenBao during bootstrap:

- API policy ([`infra/openbao/policies/api-policy.hcl`](../../infra/openbao/policies/api-policy.hcl)):
  - `secret/data/workspaces/*`: `create`, `read`, `update`, `delete`
  - `secret/metadata/workspaces/*`: `read`, `delete`, `list`
  - `auth/token/lookup-self`: `read`
  - `auth/token/renew-self`: `update`
- Worker policy ([`infra/openbao/policies/worker-policy.hcl`](../../infra/openbao/policies/worker-policy.hcl)):
  - `secret/data/workspaces/*`: `read` ONLY (write/update/delete return HTTP `403 permission denied`)
  - `auth/token/lookup-self`: `read`
  - `auth/token/renew-self`: `update`

Runtime enforcement inside `OpenBaoSecretStore.assertRuntimePolicy()` and `OpenBaoSecretStore.getRealProviderReadiness()` calls `GET /v1/auth/token/lookup-self` and refuses to boot or onboard real providers if the active token carries the `root` policy, if TLS (`https://`) is absent, or if `OPENBAO_SECURITY_MODE` is not `hardened`.

## Initial Bootstrap

```powershell
node infra/openbao/scripts/bootstrap.mjs
```

Outputs (all excluded via `.gitignore`):
- `infra/openbao/certs/`: Local CA (`ca.crt`, `ca.key`) and server certificate (`server.crt`, `server.key`) with SANs for `localhost`, `openbao-secure`, and `127.0.0.1`.
- `infra/openbao/secrets/init.json`: Shamir unseal keys and offline emergency bootstrap token (`mode 0600`). Move unseal shares and `root_token` to an offline secrets vault / hardware manager in production.
- `infra/openbao/secrets/api.env` and `infra/openbao/secrets/worker.env`: Non-root AppRole credentials (`OPENBAO_ROLE_ID` + `OPENBAO_SECRET_ID`) and CA path (`OPENBAO_CACERT`).

## Container Restart & Manual Unseal Procedure

After any host reboot or `docker-compose -p cloudpilot-secure -f docker-compose.secure.yml restart openbao-secure`, OpenBao starts in a sealed state (`HTTP 503`, `sealed: true`) until threshold unseal keys are supplied:

```powershell
# Using gitignored local init.json:
node infra/openbao/scripts/unseal.mjs

# Or supplying key shares explicitly via environment variable:
$env:OPENBAO_UNSEAL_KEYS="<share-1>,<share-2>"
node infra/openbao/scripts/unseal.mjs
```

All KV v2 secrets persisted in Raft storage remain intact across restarts and become readable as soon as the 2-of-3 threshold is met.

## Backup and Recovery (Raft Snapshots)

Create a timestamped encrypted Raft snapshot (using an operator token supplied transiently via environment variable, never runtime `.env`):

```powershell
$env:OPENBAO_BACKUP_TOKEN="<offline-operator-token>"
node infra/openbao/scripts/backup.mjs
```

Snapshots are written to gitignored `infra/openbao/secrets/backups/openbao-raft-<timestamp>.snap`.

Restore from a snapshot during recovery:

```powershell
$env:OPENBAO_BACKUP_TOKEN="<offline-operator-token>"
node infra/openbao/scripts/backup.mjs --restore infra/openbao/secrets/backups/openbao-raft-<timestamp>.snap
```

## Verification Checklist

Run the automated hardening verification suite against the running `cloudpilot-openbao-secure` container:

```powershell
node infra/openbao/scripts/verify-hardening.mjs
```

This checks:
1. API AppRole over TLS confirms `getRealProviderReadiness().ready === true`.
2. Hardened mode rejects the root token in `assertRuntimePolicy()`.
3. API AppRole writes a secret under `secret/data/workspaces/...` and Worker AppRole reads it.
4. Worker AppRole write (`putSecret`) and delete (`deleteSecret`) fail with HTTP `403 SECRET_PERMISSION_DENIED`.
5. Unauthenticated / unauthorized tokens fail with HTTP `403`.
6. Restarting OpenBao enters `sealed` state; unsealing restores access and confirms the stored secret persists intact.

## Production Hardening Recommendations

- Use CA-signed TLS certificates from an internal PKI or ACME issuer rather than self-signed certificates, and store private keys with strict host ownership (`chown 100:1000` and `chmod 0400` inside Linux container hosts).
- Configure Cloud KMS / HSM auto-unseal if unattended restarts are required.
- Enable audit logging inside `openbao.hcl` (`bao audit enable file`) and distribute `init.json` Shamir key shares across separate operators instead of keeping them on the host filesystem.
- Rotate `secret_id` values periodically (`POST /v1/auth/approle/role/<role>/secret-id`) and revoke the offline bootstrap root token once operator backup policies are delegated.
