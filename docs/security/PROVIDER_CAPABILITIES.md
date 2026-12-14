# Provider security capabilities

| Source | Available evidence | Status |
| --- | --- | --- |
| Mock Cloud compute, object storage, database and network | Typed configuration fields | Implemented and mock-tested |
| Mock Cloud identity | Two synthetic role profiles, privilege classification, permission summaries, age, expiry, MFA and last-used days | Implemented and mock-tested |
| Mock Cloud DNS | Unsupported configuration recorded as unevaluated | Deliberately unavailable |
| Cloudflare | Existing read-only inventory adapter only | Security adapter disabled pending acceptance |
| AWS, Supabase, DigitalOcean, Azure, Google Cloud and remaining providers | No security adapter | Planned |
| Local dependency reports | Vulnerability-only JSON normalization | Optional, fixture-tested |

The default mixed scenario includes public and private configurations, unrestricted ingress, missing database backup evidence, excessive grants, disabled logging and a credential near expiry. The compliant fixture supplies passing evidence for supported controls. Other fixtures model missing evidence, partial discovery, permission denial and total failure. Every result and finding is simulated. The mock provider never contacts a cloud endpoint.

Cloudflare is the next candidate only after inventory acceptance. Confirm the official API contract for each TLS, DNS, zone, logging or storage check and verify that read-only permissions already cover it. Bound any destination, account, zone, response size, rate and timeout. Add fixtures for missing permissions, pagination and partial data. Obtain separate authorization for live acceptance. Do not assume a subscription, activate paid security features or broaden inventory credentials.

## Optional local reports

The [Trivy reporting format](https://trivy.dev/docs/latest/configuration/reporting/) is the input for an offline normalizer. Only use reports from CloudPilot, approved dependencies, local development environments or authorized images. The command reads one fixed path, excludes scanner descriptions, source and secret matches, and validates package names, installed versions, advisory IDs, severity and available fixes. The normalizer supports a bounded subset of identifiers and version syntax. Unsupported input fails closed. No binary is installed, no scan is launched and no upgrades are performed. See [setup](../SETUP.md#security-assessments).
