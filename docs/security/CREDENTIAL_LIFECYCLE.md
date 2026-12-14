# Credential lifecycle and IAM review

The API computes an inventory reference status in PostgreSQL by comparing the reference path to the workspace and account IDs. Only a linked, unverified or disconnected status leaves the query. A linked status does not prove that the secret still exists. The API checks grant expiry, enabled state and inventory version before reporting an active management grant. The connection path, secret values, tokens, provider responses and management references are excluded from security responses.

| Field | Source and interpretation |
| --- | --- |
| Account, type and scope | Existing account metadata and inventory purpose |
| Connected time | CloudPilot account creation |
| Last rotation | Last successful reconnect audit entry, a local replacement event. Upstream rotation time is unknown |
| Last validation | Latest successful onboarding, validation or reconnect audit event |
| Credential creation, provider expiration and revocation | Unknown unless explicit metadata is available. Disconnecting an account does not establish provider revocation |
| Management expiration | Existing local management grant metadata, when present |
| Age, expiration, MFA, last used and permission scope | Simulated IAM profile only |

The synthetic administrator grants all mock actions and is classified privileged. The synthetic reader has inventory-only permissions. The IAM scope control flags broad simulated permissions for review. No effective access is inferred from incomplete real policies. Missing MFA and age evidence remain unknown. The age threshold is 90 days. Expiration uses the active workspace warning window. The fixture operator is 104 days old with seven days remaining.

The worker has no OpenBao AppRole, no secret-store calls and no dotenv loader. It checks the account credential revision at claim and publication. Give it only restricted database and queue access. Process isolation and database grants are deployment responsibilities. The original [OpenBao hardening and recovery instructions](OPENBAO_HARDENING.md) still apply to the API and inventory and operations workers. Credential replacement uses the existing authorized account workflow. Security assessments never rotate, revoke or change permissions.
