# Finding lifecycle

A failed technical check generates a workspace-scoped finding. The fingerprint is SHA-256 over a JSON tuple of workspace, account, resource or identity scope, rule ID and rule version. The unique key prevents repeated findings for the same assessment subject. The first timestamp survives repeat detections. The latest detection, evaluation, normalized evidence, severity and remediation guidance remain available.

## State changes

- New failures start open. A reviewer can acknowledge an open finding, start review or reopen it. An administrator or owner can classify a false positive using a controlled reason. No manual transition can mark a finding resolved.
- An exception request binds a finding and episode, reason code, requester, creation time and expiration in 1–90 days. The UI offers 30 days. Only one pending or approved request can exist per finding. A different owner or administrator may approve or reject. The API checks the current episode, review state, expiration and actor before acceptance.
- The worker checks pending and approved exception expirations every scan. An expired exception returns the relevant active episode to review and emits a single notice. Until the worker is running again, expired records may still appear in their previous state. Accepted risks still contribute failures to the technical score.
- A failed assessment never resolves findings. Unknown, skipped and unevaluated checks leave the last verified finding timestamp intact. Passing checks from a partial run cannot advance that timestamp or resolve the finding. Partial discovery can report new failures while preserving existing issues. Missing fields, removed policy requirements and unsupported resources cannot resolve prior findings. Resolution requires a complete run and a passing reevaluation of that specific rule and subject. Resolution closes pending and approved exceptions.
- A new failure after resolution reopens the same fingerprint, increments its episode and emits one recurrence event. A different rule version is a distinct fingerprint. Reviewing older versions remains a manual task.

## Notification and audit trail

Detection, recurrence, resolution, review decisions and expiry have scoped events and audit entries. The event table records shared acknowledgement separately from finding status. Initial high and critical failures always notify. The workspace threshold can include lower severities. Credential expiration, failed assessments, expired exceptions and recurrence notify independently. Event uniqueness prevents duplicate run, episode and expiration notifications. The latest 100 notices are shown per account. There is no email, webhook or automatic infrastructure response.

Finding details preserve the last failed evidence even after resolution. Review the corresponding assessment's control outcomes for current results. See [advisory remediation](REMEDIATION.md).
