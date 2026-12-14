# Alert evaluation and recovery

Owners and admins add one rule per condition per target in **Alert Rules**. Pick a threshold where applicable and 1–10 consecutive evaluations. Rules start awaiting evaluation. Evaluation is prospective. A healthy check resolves the condition. Breaches enter pending until the configured count, then firing. One firing notice and one recovery notice are possible per episode. An unknown measurement cannot resolve an active utilization alert.

| Condition | Evaluation |
| --- | --- |
| High CPU, memory or disk | Collected utilization at or above the threshold, in percent |
| Endpoint unavailable | A completed authorized check did not meet its expected status or deadline |
| Missing telemetry | Missing, stale, denied, failed or disconnected collection, or overdue work |
| Worker failure | A failed collection or work overdue by more than 90 seconds |
| Queue backlog | Number of queued monitoring runs in this workspace at or above the threshold |

The API evaluates queue backlog and overdue work every 30 seconds with `MONITORING_ENABLED=true`. It can detect work that never reached Redis. It does not reveal other workspaces' queue depth. Worker and missing-data rules also evaluate collection outcomes. These checks depend on a running API and database. Process health in [Prometheus](PROMETHEUS.md) is independent.

The evaluator serializes writes by workspace, tracks the most recent evidence key, and uses a unique rule, episode and event constraint. It reuses the in-app channel, read acknowledgement helper and audit log. The console shows the latest 100 workspace notifications. Acknowledgement is shared. Reading a notice does not resolve an alert. Maintenance suppresses evaluation until the window ends, while collection continues. The console offers one hour or early cancellation. The API supports up to one day. Pausing a monitor cancels active work. There is no outbound delivery or automated resource action.

Viewers can read telemetry. Operators can also request collection. Only owners and admins can manage monitors, rules, maintenance and shared read state. Rule replacement and deletion are deferred.
