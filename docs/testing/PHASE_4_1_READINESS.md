# Phase 4.1 stabilization and migration readiness

14 December 2026

## Source and CI

The checkout started clean on `main`. The local branch, local tracking branch and current GitHub main all matched `3d6778e17e6683a0ef897f977a4a350695d6bee8`. The local remote still uses the old repository spelling. Its configuration was preserved. A SHA-256 comparison verified 183 tracked files copied into ignored `build/phase5-base`. This checkpoint excludes local credentials, configuration overrides and application data.

[CloudPilot CI run 49217085489](https://github.com/Vaishnav0299/CloudPilot/actions/runs/49217085489) completed successfully. The verification job finished at 05:09:11 UTC and the browser job at 05:11:31 UTC. The preceding three main runs were also successful. No failing job was present in this set. These results cover the reviewed revision only.

## Hosted PostgreSQL

The configured database uses the Supabase transaction pooler on port 6543. A separate direct migration URL was absent. Inspection used a read-only transaction, metadata and aggregate checks. No hosted migration was run.

| Check | Result |
| --- | --- |
| Drizzle history | Two entries. Both timestamps and SQL digests match the repository, allowing line ending differences. |
| Existing schema | All 12 tables from the 0001 snapshot and every expected column name were present. |
| Pending operations | The 11 additional 0002 tables and both supporting inventory indexes are absent. |
| Pending FinOps | The 18 additional 0003 tables are absent. |
| Referential preflight | Zero duplicate workspace and account ID pairs, zero resources with a mismatched or missing parent account. |

The checks do not establish privileges, every column type, current lock contention or recovery point availability. Migration 0002 creates scoped keys before dependent foreign keys. Migration 0003 introduces 18 RLS-enabled tables with no browser policies. Preserve the trusted backend connection and verify server permissions. Review exposure of all earlier public tables before enabling a Data API.

**Existing installation is pending operator review.** Confirm a recent protected backup, point-in-time recovery availability or a tested logical backup, a maintenance window and a direct or session-mode migration connection. Check the target and journal again before applying any explicitly authorized migration. The migrator prefers `DIRECT_DATABASE_URL`. Its default command applies every pending file in the checkout. Pin the intended revision first.

## Disposable verification

PostgreSQL 17 on loopback port 15436 and Redis on 16383 used independent temporary filesystems. Fresh migration reached four entries. A second database applied 0000, 0001, 0002 and 0003 individually. A synthetic workspace survived the upgrade. Repeating the migrator retained four entries. A custom-format `pg_dump` restored to a separate empty database with the same four entries and sentinel workspace. This proves the rehearsal on the temporary database only. Keep the hosted deployment blocked until backup evidence and explicit authorization are available.

Rollback should stop new jobs, preserve database and vault backups, and deploy the prior source in a separate checkout. Leave additive tables and the journal intact. Reverting application code cannot recover data after a destructive change.

## Vault

Read-only Docker inspection found the former `CloudPilet` path on certificate and policy mounts and on the configuration directory. The existing Raft store is `cloudpilot-secure_cloudpilot_openbao_secure_data` mounted at `/openbao/file`. A Compose dry run proposed a container rebind with the same volume. The local server certificate verified against the CA and matched the server key and loopback IP. It expires in March 2029. Local operator material and a December 10 snapshot were present. Backup restorability for the original vault is unverified. The API and inventory AppRole files reference valid CA paths. The operations role file was missing.

The original vault and hosted database are isolated from the test stack. A disposable TLS OpenBao installation on 18206 passed root-token rejection, API and worker permission checks, denial of cross-role operations, credential purge, restart sealing, controlled unseal and persistence verification. The three roles and keys belong only to that disposable installation. See [checkout recovery](../security/OPENBAO_HARDENING.md#recover-after-a-checkout-move). Do not bootstrap an existing store.

### Authorized checkout recovery

After operator approval, the Compose dry run, existing image digest, snapshot presence, keys and Raft mount were rechecked. The documented single-service rebind replaced the obsolete host mounts, keeping the exact named storage volume and image. The CA-verified listener on loopback 8202 reported initialized and sealed before controlled unseal. It then returned HTTP 200, Docker reported healthy with zero restarts, and both existing API and inventory AppRoles passed readiness and expected-policy checks. No credentials, policies, keys, volumes or application records were replaced. The operations role file is still absent. Provisioning it requires a separate decision. Invasive denial and restart tests were confined to the disposable vault.

### Additive migration after stabilization

The independent upgrade and clean installation also passed through `0004_observability_foundation.sql`. All nine new tables enable RLS, with no browser policies. A fresh installation has 50 application tables, including 27 with RLS. A separate custom-format dump of the upgraded database restored into another empty database with the sentinel workspace, five journal entries and the same table and RLS counts. The hosted installation still requires review of all three pending migrations, 0002 through 0004.

## Cloudflare test stability

The integration case created a separate PGlite instance, loaded the WASM engine and ran every migration inside its five-second test deadline. The transport is deterministic and intercepted. A single cold setup took 2,326 ms. Three simultaneous initializations took 1,185, 2,619 and 4,732 ms. The original case passed alone in 2,030 ms. This supports resource contention during setup as the likely cause, without proving the specific scheduler timing of the earlier failure.

The database now has a suite fixture and independent cleanup with the same setup budget as the other database suites. The request assertions keep the original five-second deadline. Playwright uses one browser worker and verifies the disposable API identity for all runs, including inventory-only runs. Missing or mismatched identifiers stop fixture creation.
