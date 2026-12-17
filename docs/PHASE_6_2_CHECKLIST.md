# Phase 6.2 release checklist

See the [operator runbook](security/RELEASE_ACCEPTANCE.md), [capability matrix](security/PROVIDER_CAPABILITIES.md) and [verification report](testing/PHASE_6_2_REPORT.md). Record approval and outcome for each release gate independently.

## Development review

- [x] Review the 31 modified and 15 new Phase 6.1 files and the original incident record.
- [x] Confirm the accepted head, merge tree, remote HEAD and prior CI. Fast-forward the review branch without rewriting history or dropping changes.
- [x] Check migration identity, order, digests, refusal paths, row preservation and LF handling.
- [x] Review typed provider evidence, tenant and revision fences, partial collection, finding recurrence, notices, score suppression and source labels.
- [x] Verify disposable TLS, role separation, root denial, purge and restart persistence.
- [x] Record the final frozen install, uncached suite and six isolated browser results against the SQL-backed candidate.
- [ ] Confirm staged file inventory, whitespace, example values, secret and artifact checks.
- [ ] Publish the authorized review branch and open the proposed PR to main.
- [ ] Verify both CI jobs for the exact PR head. Repeat after any new push. Require independent review before merge.

## Production review

- [ ] Obtain database identity and read-only scope approval, investigate the hosted incident and obtain owner sign-off.
- [ ] Establish protected backups, actual PITR coverage, successful separate restoration and application compatibility.
- [ ] Rehearse representative workload and contention. Approve the maintenance window, target, digests and rollback plan separately before any hosted migration.
- [ ] Verify original OpenBao identity, original backup integrity, isolated restore and credential references with the approved custodians.
- [ ] Authorize and verify the original operations AppRole under its exact least-privilege policy.
- [ ] Obtain account and zone approval for each live Cloudflare inventory service and separate security read. Verify permissions, visibility, redaction and evidence.
- [ ] Obtain deployment and rollback approval. No merge or deployment is authorized here.

Keep unsupported providers, live security execution, autonomous remediation and Phase 7 disabled.
