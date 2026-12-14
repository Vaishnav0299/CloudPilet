# Billing capabilities

| Provider | Billing status | Permissions and cost |
| --- | --- | --- |
| Mock Cloud | Payer identity, paginated daily charges, usage quantities, adjustments and applied credits | Local simulator. No credentials, cloud permissions, exports or paid calls |
| AWS | Planned first real integration | Disabled. No STS role, Cost Explorer query or paid export configured |
| DigitalOcean | Planned after AWS | Disabled. No balance, invoice or billing-history scope requested |
| Cloudflare | Inventory only | Existing inventory token is never used for billing |
| Azure, Google Cloud, Vercel, Supabase, Oracle Cloud, Hetzner | Planned | No credentials, permissions or billing endpoints enabled |

Only Mock Cloud exposes billing capabilities. The current worker refuses secret-bearing sources. It has no inventory or operation credential reader. The mock source does not provide invoice totals, promotional balances, expiry, free-tier allowances or native forecasts. Currency conversion uses manually recorded historical rates. Unsupported dashboard modules remain disabled.

Before accepting each real provider, verify the official endpoint, permissions, pricing, pagination, organization hierarchy, service limits and export format. Require a separate billing-only OpenBao role and credential path, verified payer binding, rotation checks, query budgets, bounded retries and review of potential charges. Never repurpose an infrastructure credential. No paid query, export or external notification is authorized by enabling a dashboard.
