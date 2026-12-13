# OpenBao hardening and recovery

Use the local development store only for isolated Mock Cloud tests. It runs in memory on `http://127.0.0.1:8200` and loses its secrets on restart. The API blocks real connections when the store is insecure. The worker also checks readiness before loading Cloudflare credentials.

## Runtime access

The secure Compose project uses Raft storage at `/openbao/file` and publishes the TLS listener only at `https://127.0.0.1:8202`. Docker mounts the server certificate, server key, public CA certificate and configuration. Keep the CA private key and operator material outside the container. On Linux, grant the service user or group read access to the server key and keep it private to that identity. On Windows, restrict access through filesystem permissions.

| Service | Required policy | Credential access |
| --- | --- | --- |
| API | [cloudpilot-api](../../infra/openbao/policies/api-policy.hcl) | Create, read, update and delete workspace credentials. Delete KV metadata to purge versions. Issue, replace and purge management credentials without reading them. |
| Worker | [cloudpilot-worker](../../infra/openbao/policies/worker-policy.hcl) | Read workspace credentials. Writes and deletes are denied. |
| Operations | [cloudpilot-operations](../../infra/openbao/policies/operations-policy.hcl) | Read `secret/data/management/*` only. Inventory reads, writes and deletes are denied. |

Each service checks its token with `lookup-self`. The required policy may appear alongside `default`. A root token, missing policy, switched service role, unexpected extra policy or insecure endpoint blocks hardened startup. Provider readiness also requires an initialized, unsealed vault. OpenBao policies cover the workspace path prefix. CloudPilot enforces tenant membership and verifies each credential reference against workspace and account IDs.

## First installation

Run from a trusted operator shell with Docker Compose, OpenSSL and the workspace packages built. Use bootstrap for a **new** store. It provisions local key material and AppRole credentials.

```powershell
pnpm build
node infra/openbao/scripts/bootstrap.mjs
```

Bootstrap generates TLS material under `infra/openbao/certs`, starts the secure project, initializes Raft with three unseal shares and threshold two, unseals it and installs the runtime roles. A newly created `secret/` KV v2 mount is configured for one retained version. Existing mounts retain their settings. Check existing retention before rotating a previously stored secret. If an empty store is detected alongside an existing `init.json`, initialization stops. Check the project name and data mount before proceeding.

- Protect `infra/openbao/secrets/init.json` immediately. It contains the bootstrap root token and all unseal shares. In production, separate the shares between custodians, delegate backup and recovery access and revoke the bootstrap token after provisioning. Never put operator material in the runtime environment.
- Restrict `api.env`, `worker.env` and `operations.env` to their respective service identities. The local bootstrap issues reusable secret IDs. In a deployed environment provide separate credentials through the deployment's secret manager and rotate those IDs regularly.
- Use the [runtime setup](../SETUP.md#cloudflare-with-hardened-openbao) to start the local services. Verify that each generated `OPENBAO_CACERT` still resolves after moving a checkout. Maintain TLS verification.

## Upgrade a two-role installation

Verify the existing storage, mounts, TLS trust and backups first. During authorized maintenance use an operator identity to apply the [API policy](../../infra/openbao/policies/api-policy.hcl) and [operations policy](../../infra/openbao/policies/operations-policy.hcl) under their respective policy names. The inventory policy stays unchanged. Create a third AppRole with only `cloudpilot-operations`, a one-hour token TTL and a 24-hour maximum. Supply its role ID, separate secret ID, hardened HTTPS address and CA path to the operations process alone. Keep the two existing runtime identities separate. An operator can follow the policy and AppRole calls in the bootstrap script. Rerunning local bootstrap issues new AppRole secret IDs and rewrites the generated environment files.

Use `secret/data/workspaces/*` for inventory and `secret/data/management/*` for management. Never copy an inventory credential into the management path. On Linux the pinned image runs as UID 100 and GID 1000. Ensure the server key is readable by that identity and leave the signing key private. [OpenBao policies](https://openbao.org/docs/concepts/policies/) and [AppRole authentication](https://openbao.org/docs/auth/approle/) describe these controls.

## Restart and unseal

A restarted server is sealed until two distinct valid shares are supplied. The local helper can read the protected initialization file. Alternatively, inject two comma-separated shares via `OPENBAO_UNSEAL_KEYS` in the operator environment and clear that variable immediately afterward. Avoid entering literal shares in shell history.

```powershell
node infra/openbao/scripts/unseal.mjs
```

Check that the service is active, the application health endpoint reports TLS and the expected AppRoles can authenticate. Starting a new vault does not recover old references.

## Recover after a checkout move

A restart loop with `stat /openbao/custom-config/openbao.hcl: no such file or directory` can mean Docker retained an obsolete host path. A simple restart reuses the old mounts. From the current checkout, inspect the host files, container and original Raft volume. The following project and volume names match the default secure installation.

```powershell
Get-Item infra/openbao/config/openbao.hcl,infra/openbao/certs/ca.crt,infra/openbao/certs/server.crt,infra/openbao/certs/server.key
docker inspect --format '{{range .Mounts}}{{.Source}} {{.Destination}}{{println}}{{end}}' cloudpilot-openbao-secure
docker volume inspect cloudpilot-secure_cloudpilot_openbao_secure_data --format '{{.Name}}'
docker compose --dry-run -p cloudpilot-secure -f docker-compose.secure.yml up -d --no-deps openbao-secure
```

Confirm the original named volume is the one mounted at `/openbao/file`, the operator has the matching unseal shares and the certificates belong to this installation. Stop if any of these are missing or the preview would create a different data volume. Check for a recent protected backup. During authorized maintenance, rebind the service to the current checkout with the same Compose project, wait for the TLS listener and unseal it.

```powershell
docker compose -p cloudpilot-secure -f docker-compose.secure.yml up -d --no-deps openbao-secure
node infra/openbao/scripts/unseal.mjs
```

Keep the original volume, keys and AppRoles. Do not use volume removal or bootstrap to repair missing mounts. If a role file references an old checkout, update only its CA certificate path. Verify `GET /health` after restarting the API and worker in AppRole mode.

## Backup and recovery

Supply a short-lived operator token through `OPENBAO_BACKUP_TOKEN`. The local helper can also use the operator file when present. Run the following on an active server.

```powershell
node infra/openbao/scripts/backup.mjs
```

Protect `infra/openbao/secrets/backups/openbao-raft-*.snap` as sensitive data, store a verified copy off-host and retain the matching unseal shares separately. Coordinate recovery with PostgreSQL backups. A vault restore can reintroduce credentials that have since been rotated.

**Restore replaces vault state.** Stop application traffic, preserve the current state first and use a separate recovery environment with matching keys. Verify the target and snapshot before the following operator action. Set `$snapshot` to the selected snapshot path.

```powershell
node infra/openbao/scripts/backup.mjs --restore $snapshot
```

Check seal status and unseal as needed. Verify AppRole identity, test access with a non-sensitive sentinel and reconcile credential references and versions before allowing syncs. Revoke obsolete grants at the cloud provider. Clear operator environment variables after use.

## Verification

Run only on an isolated installation or during a maintenance window. The script uses the local operator material, writes a random test path and **restarts the secure service**.

```powershell
pnpm build
node infra/openbao/scripts/verify-hardening.mjs
```

It checks TLS, all three runtime policies, root rejection, unauthorized access, worker write and delete denials, sealed restart, unseal, persistence, credential replacement and deletion. It expects a missing-secret response after purge. Backup and recovery remain separate operations.

## Provider rotation and disconnect

**Reconnect** validates a replacement for the same external account and supersedes old syncs. Verify the new sync before revoking the old token in Cloudflare. **Disconnect** purges the local credential and removes the connection and its inventory from CloudPilot. Revoke the upstream grant separately. After any interruption between a vault write and a database commit, verify the account and reconnect if needed.
