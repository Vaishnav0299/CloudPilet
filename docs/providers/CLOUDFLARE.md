# Cloudflare Provider Integration

CloudPilot supports read-only infrastructure discovery across multiple Cloudflare accounts per workspace through `@cloudpilot/providers-cloudflare`.

## Supported Authentication Modes

CloudPilot strictly requires scoped, read-only **Bearer API Tokens** (never Global API Keys and never write permissions):

1. **User-owned API Token** (`tokenType: "user"`):
   Validated via `GET https://api.cloudflare.com/client/v4/user/tokens/verify`.
   Reference: [Cloudflare API Token Creation Guide](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/).
2. **Account-owned API Token** (`tokenType: "account"`):
   Validated via `GET https://api.cloudflare.com/client/v4/accounts/{account_id}/tokens/verify`.
   Reference: [Cloudflare Account-Owned Tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/).

In addition to verifying that the token is `active` and not expired, CloudPilot verifies `GET /accounts/{account_id}` so a token valid for a different account cannot connect an inaccessible Account ID.

## Fixed Origin & SSRF Controls

All Cloudflare requests target a fixed trusted origin (`https://api.cloudflare.com/client/v4`). Relative paths are validated against escaping the API base URL, timeouts cancel hung requests cleanly, and credentials/Bearer headers are scrubbed from errors, logs, database metadata, queue payloads, and UI state.

## Required Token Permissions (Read-Only Only)

| Service / Capability | Official Endpoint Used | Required Scoped Permission | Resource Type |
| --- | --- | --- | --- |
| Account verification (minimum required) | `GET /accounts/{account_id}` | **Account -> Account Settings: Read** | Account metadata only |
| Zones (domains) | `GET /zones?account.id={account_id}` | **Zone -> Zone: Read** | `cloudflare.zone` (`dns_zone`) |
| DNS Records | `GET /zones/{zone_id}/dns_records` | **Zone -> DNS: Read** | `cloudflare.dns_record` (`network`) |
| Workers Scripts | `GET /accounts/{account_id}/workers/scripts` | **Account -> Workers Scripts: Read** | `cloudflare.worker` (`serverless_function`) |
| Cloudflare Pages Projects | `GET /accounts/{account_id}/pages/projects?per_page=10` | **Account -> Cloudflare Pages: Read** | `cloudflare.pages_project` (`serverless_function`) |
| R2 Object Storage Buckets | `GET /accounts/{account_id}/r2/buckets` | **Account -> Workers R2 Storage: Read** | `cloudflare.r2_bucket` (`object_storage`) |

Cloudflare Official API Docs:
- Zones List: https://developers.cloudflare.com/api/resources/zones/methods/list/
- DNS Records List: https://developers.cloudflare.com/api/resources/dns/resources/records/methods/list/
- Workers Scripts List: https://developers.cloudflare.com/api/resources/workers/resources/scripts/methods/list/
- Pages Projects List: https://developers.cloudflare.com/api/resources/pages/resources/projects/methods/list/
- R2 Buckets List: https://developers.cloudflare.com/api/resources/r2/resources/buckets/methods/list/

## Explicit Non-Fetch & Sanitization Boundaries

- CloudPilot **does not** fetch Worker JavaScript/WASM bundles (`/content`), Worker secrets, Cloudflare Pages environment variables (`deployment_configs.*.env_vars` are explicitly stripped via allowlist), or R2 bucket objects/contents.
- Pagination enforces Cloudflare's upstream `per_page=10` ceiling on Pages projects and cursor termination checks on R2 buckets.
- `Retry-After` headers and bounded exponential backoff with jitter handle HTTP `429` and transient `5xx` responses cleanly under a per-account concurrency limit (`3` in-flight requests).

## Partial Sync & Safe Reconciliation Model

Each service scope tracks its status independently (`authorized`, `permission_denied`, `unsupported`, `temporarily_unavailable`, `unknown`):
- If Zones and Workers succeed while DNS returns `403 permission_denied` or R2 returns `502 temporarily_unavailable`, Zones and Workers synchronize normally and the account remains `connected` with a `PARTIAL_SYNC` indicator.
- Upstream deletion reconciliation executes **strictly within scopes that completed authorized discovery** in that sync run. Pre-existing DNS or R2 inventory from earlier runs is preserved and surfaced as stale instead of being falsely deleted.
- Stable resource IDs follow `cf:<accountId>:<service>:<resourceId>` so token rotation/reconnect never duplicates or churns discovered resources, and DNS records retain `parentExternalId` pointing to their parent zone.

## Connecting Your First Real Cloudflare Account

1. Ensure hardened OpenBao is running and initialized (see [OpenBao Hardening Guide](../security/OPENBAO_HARDENING.md)):
   - Verify `GET http://127.0.0.1:3001/health` reports `"secretsMode":"hardened"` and `"secretsTls":true`.
2. In the Cloudflare Dashboard, open **My Profile -> API Tokens** (user-owned) or **Manage Account -> Account API Tokens** (account-owned) and create a custom token with the read-only permissions above (Account Resources: Include only your target account; Zone Resources: All zones from that account or specific zones).
3. Copy your 32-character Cloudflare Account ID from the Cloudflare Dashboard URL or Account overview sidebar.
4. In CloudPilot Console (`Cloud Accounts -> Connect cloud account`), choose **Cloudflare**, enter Display Name, Account ID, Token Type, and your Scoped API Token, then click **Connect account**.
5. Review the service capability pills (`Zones: authorized`, etc.) and navigate to **Resource Inventory** once the background sync completes.

## Rotating Tokens, Troubleshooting & Disconnecting

- **Token rotation / Reconnect**: Click **Reconnect** on the Cloudflare account row and submit the replacement scoped token. API increments `credential_version`, supersedes older queued sync jobs, stores the new token in OpenBao, preserves existing resource identities, and triggers a fresh sync.
- **503 SECURE_SECRETS_REQUIRED on onboard**: You are connected to dev-mode OpenBao or `InMemorySecretStore`. Switch API and Worker runtime configuration to `infra/openbao/secrets/{api,worker}.env` backed by `docker-compose.secure.yml`.
- **403 / permission_denied on specific scope**: Update the token permissions in Cloudflare Dashboard and click **Validate** or **Sync**. Existing resources for that scope remain safe until authorized.
- **Disconnect**: Click the disconnect trash action to purge the token from OpenBao KV v2 and remove workspace-local account and resource records (real Cloudflare resources are never touched).
