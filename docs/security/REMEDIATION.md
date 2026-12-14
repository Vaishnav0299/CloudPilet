# Advisory remediation

The security API builds a proposal from a scoped finding, normalized evidence, target and trusted rule guidance. It includes the expected benefit, dependencies, downtime, cost, risk, permission and approval requirements. No proposal is executable by the assessment worker.

For a current backup finding, the API checks the Mock Cloud management adapter's snapshot support, account status and target identity. If supported, authorized operators can request a preview from the existing Phase 3 management endpoint. That endpoint independently enforces its vault, resource, actor, grant and policy checks. A preview can be unavailable on systems missing the operations role. Snapshot creation is a possible recovery step. It cannot establish that a backup schedule or restore procedure works.

Any actual request must go through **Resource Inventory** and the existing management preview, confirmation, cost acknowledgement, idempotency and approval workflow. Security cannot submit or approve it directly. An owner or admin can associate a succeeded mock snapshot operation with an unresolved backup finding through the security API only when workspace, account, resource and supported action match. Linking does not resolve the finding. A later successful control evaluation is required.

Unsupported actions show manual guidance. No cloud access, automatic remediation, permission change, credential update or paid security product is enabled. See [resource operations](../RESOURCE_ACTIONS.md).
