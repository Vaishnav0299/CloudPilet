# Monitoring architecture

CloudPilot keeps two separate data paths. Resource and availability history belongs to a workspace in PostgreSQL. Prometheus holds a small set of process aggregates for the installation operator. Neither path requires billing access, infrastructure grants or provider secrets.

## Workspace data

1. Hono authenticates the session, resolves membership and checks the requested monitoring permission. Writes require a JSON body and check any supplied Origin against the configured web origins. Configuration and alert transitions are audited. Responses are marked `no-store`.
2. A transaction locks the workspace for a short configuration or claim change. A source stores the metric catalog. A target binds a resource to its account, workspace and external identities, or points to one approved endpoint. Each workspace can configure up to 100 monitors. The inventory chooser shows the first 500 resources by name.
3. The API persists an initial or manual run. Every two seconds the separate worker scans up to 50 due targets and republishes up to 100 queued runs using the run ID as the BullMQ job ID. Redis carries only workspace, target and run IDs. At most one queued or running row can exist per target. Manual requests coalesce and new starts must be at least five seconds apart.
4. A claim token and configuration revision fence concurrent completions. Collection runs outside locks, with two processors and at most ten starts per second. Mock calls have a five-second deadline per attempt, with up to three attempts for retryable errors. Lost claims older than 60 seconds can be reclaimed, up to three claims. A settings change cancels active runs. The worker verifies identity again before publishing.
5. The transaction commits the run, normalized sample, optional check result, health and alert changes. The API also checks overdue work independently every 30 seconds when monitoring is enabled. A stopped API cannot perform these checks.
6. The worker prunes terminal runs and dependent HTTP results hourly. `MONITORING_RETENTION_DAYS` defaults to 7 and accepts 1–30. Audit entries, configuration, alert state and notifications have separate lifetimes. Dashboard lookbacks are bounded to seven days.

Migration [0004](../../packages/db/drizzle/0004_observability_foundation.sql) adds nine tables. Source definitions live in JSON on the source, and a run holds a single sample of five fixed values. Composite foreign keys prevent cross-workspace relationships. RLS is enabled without browser policies. As with billing, a trusted server connection needs appropriate database access. Application authorization and explicit workspace predicates protect every read and write, including history, rule joins and notification updates. The worker alone scans due work across tenants. Never use a database owner connection in the browser.

## Service data

With monitoring enabled, the API and workers write atomic numeric snapshots on the host. An optional isolated [Prometheus profile](PROMETHEUS.md) scrapes the local bridge. Service metrics carry no tenant labels. There is no PromQL proxy, web metrics endpoint, remote write receiver or user-supplied scrape target.

See [capabilities](PROVIDER_CAPABILITIES.md), [normalization](METRIC_NORMALIZATION.md), [uptime](UPTIME.md), [alerts](ALERTING.md), [setup](../SETUP.md#monitoring) and [verification](../testing/PHASE_5_REPORT.md).
