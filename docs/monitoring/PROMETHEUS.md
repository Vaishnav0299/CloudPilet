# Private Prometheus profile

After starting CloudPilot processes with `MONITORING_ENABLED=true`, run the following from the checkout root. Default Compose startup excludes this profile. Keep the local PostgreSQL mapping on 5433.

```powershell
New-Item -ItemType Directory -Force build/monitoring | Out-Null
docker compose --profile monitoring up -d --no-deps exporter prometheus
docker compose --profile monitoring ps
docker compose --profile monitoring exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose --profile monitoring exec -T prometheus promtool query instant http://127.0.0.1:9090 up
docker compose --profile monitoring exec -T prometheus promtool query instant http://127.0.0.1:9090 cloudpilot_worker_up
```

Wait at least one 15-second scrape interval. The single target `exporter:9200` should be up. Inactive optional workers report down. A missing API file emits no API metrics. Use the operator's Docker CLI for inspection. The internal network has no published ports and should have no additional members. Anyone with Docker administration access belongs to the trust boundary.

## Data and limits

- API and worker processes write numeric JSON snapshots every ten seconds in ignored `build/monitoring`. Keep this directory writable only by the application operator and readable by the container. One file represents one local service type. Multiple replicas writing to the same path are unsupported.
- The non-root bridge mounts only its script and the snapshot directory read-only. It accepts only GET on `/metrics`. It selects fixed fields, validates numbers, and ignores stale files after 45 seconds, oversized files above 4 KiB and invalid data. It emits only five fixed service values. URLs, query text, user identifiers, workspace identifiers, job data and errors are excluded.
- Metric names use the `cloudpilot_` prefix. API counters count requests, cumulative seconds and HTTP errors including 4xx. Health gauges cover PostgreSQL, Redis and OpenBao. Each worker reports health, waiting plus delayed plus active depth, failed BullMQ attempts and completed or failed job duration sum and count. Use service labels inventory, operations, billing and monitoring. A business failure handled inside a completed job is tracked in application history. Every service also reports cumulative process CPU seconds and resident bytes. Counters reset on process restart.
- The [scrape configuration](../../infra/monitoring/prometheus.yml) limits samples to 60, labels to five, body size to 16 KB and scrape duration to three seconds. Queries have a five-second deadline, at most two concurrent requests and 100,000 samples. Prometheus has 384 MiB and 0.5 CPU. The bridge has 64 MiB and 0.25 CPU.
- Set `PROMETHEUS_RETENTION` to a supported duration such as `12h` before startup. The default is 24h with a 256 MB block retention limit. The temporary filesystem is 320 MiB and is discarded on stop. WAL and active data also use space. This is a small development profile.

Prometheus has no workspace authorization boundary. Keep tenant samples in PostgreSQL. Never connect untrusted containers or add remote ingestion, administrative endpoints or user-controlled targets. Review [Prometheus security](https://prometheus.io/docs/operating/security/) and [configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/) before changes.

To stop only these services use `docker compose --profile monitoring stop prometheus exporter`. Existing database, cache and vault services remain running.
