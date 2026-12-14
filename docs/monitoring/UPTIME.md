# Approved HTTP and HTTPS checks

A deployment operator must verify control or explicit authorization for each destination and workspace before allowing checks. The default list is empty. Both the API and monitoring worker read the same `MONITORING_UPTIME_ORIGINS` JSON. Replace the workspace and placeholder origin with your own authorized values before enabling any real checks.

```dotenv
MONITORING_UPTIME_ORIGINS='{"workspace-id":["https://status.example.com"]}'
```

Restart both processes after a change. Workspace owners and admins choose a listed origin in **Uptime**, then set a 60–3600 second interval, a 1000–10000 ms timeout and an expected HTTP status in 200–299 or 400–599. The request is HEAD on the root path. A successful response must match the configured status. Review the endpoint's handling of HEAD first. Monitoring Settings controls pausing, expected status and interval. To revoke an origin, pause the monitor and remove that origin from both processes' configuration.

## Network restrictions

The API checks exact workspace membership in the allowlist. The worker checks again at execution. Only lowercase ASCII hostnames with implicit standard ports are eligible. Userinfo, IP literals, ports, paths, queries, fragments, non-HTTP schemes and reserved local names are rejected. A workspace may list up to 20 origins.

Every check resolves all answers, rejects any private, loopback, link-local, reserved, multicast, metadata or IPv6 answer and pins a validated IPv4 address in the request's lookup callback. Dual-stack names therefore fail closed. The original hostname is retained for Host and TLS verification. A fresh connection verifies the peer address, limits response headers, sends no user cookies or tokens and never follows redirects. Resolution and transport share a deadline. No response body or header value is persisted. Use an egress firewall as an additional deployment control.

The result records expected-status success, returned status and latency where available. A recovery follows a successful check after consecutive failures. An authorization denial is separate from a failed check. The reserved test origin is available only with the monitoring test flag and disposable stack identifier. Its fixed HTTP 200 and 12 ms are simulated without DNS or network calls. Automated tests never contact the example host.

See [OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) and [Node HTTP request options](https://nodejs.org/api/http.html).
