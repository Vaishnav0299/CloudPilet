# Metric normalization

| Field | Unit | Domain |
| --- | --- | --- |
| cpu | % | 0–100 |
| memory | % | 0–100 |
| disk | % | 0–100 |
| network | B/s | Finite, nonnegative |
| availability | % | 0–100. An individual approved HTTP check yields 100 or 0 |

A sample uses integer Unix milliseconds, UTC storage and one of healthy, degraded, unavailable or unknown. All five value keys are required. Null means no observation. A timeout on an authorized HTTP check means the endpoint did not meet its deadline. HTTP status and latency remain null on transport failure. A blocked destination has no availability observation. A missing provider value remains null in the API, chart and table.

Normalization compares workspace, internal and external account and resource IDs. It rejects unknown fields, invalid numbers, future timestamps and times at or before the last accepted sample. The database also enforces unique sample time per workspace and target. After settings change, the current revision displays scheduled, queued or running until its first result. A completed missing result is distinct from a worker with overdue work. Data older than twice the collection interval is stale. Delayed data cannot overwrite a current point. Failed, disconnected, expired and denied states do not display a prior value as current.

Series requests accept `hours` from 1 to 168 and `limit` from 1 to 240. Defaults are 24 and 120. The newest matching runs are returned in ascending start order. The sample timestamp is available separately. The chart is ordinal by run, with a dash for a missing measurement. Use the table for precise times, health and values. The current reading remains independent of the history filter.
