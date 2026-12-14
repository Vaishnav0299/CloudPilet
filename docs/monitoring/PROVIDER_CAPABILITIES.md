# Monitoring capability matrix

| Source | Available now | Evidence |
| --- | --- | --- |
| Mock Cloud compute instance | Five measurements, health and fault scenarios | Deterministic adapter, database tests and browser workflow |
| Approved HTTP or HTTPS origin | HEAD status, latency, availability and recovery | Injected DNS and transport tests plus browser fixture. No live external checks |
| CloudPilot processes | Installation-wide health and operational metrics | Local process snapshots and private Docker scrape |
| Other Mock Cloud resource types | Unsupported | Inventory remains readable |
| Cloudflare | Monitoring disabled | Inventory fixtures cover a separate adapter |
| Other cloud providers | Planned | No adapter enabled for telemetry |

The optional `MonitoringAdapter` in provider-core declares simulated status, resource health and metric definitions. Queries carry resource identity, collection time, scenario and an abort signal. Results echo identity and contain a normalized observation. The current worker instantiates only the Mock Cloud implementation. It never requests a provider token.

Scenarios include `normal`, `high`, `missing`, `delayed`, `failure` and `denied`. Normal values are stable for the same resource and minute. High usage emits 96% CPU, 94% memory and 92% disk. Missing emits null values. Delayed shifts time back three hours. The last two signal a provider failure and permission denial.

Before enabling a live adapter, require documented read-only scopes, separate credential review, time and rate budgets, identity checks, fixture coverage and explicit live-test approval. See the [backlog](../IMPLEMENTATION_PLAN.md#unfinished-work-at-the-phase-5-boundary).
