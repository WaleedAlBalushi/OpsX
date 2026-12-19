# 2026-11-08 · Change Management C1 + C2: workspace, lifecycle, targets

Plan: `docs/CHANGE_MANAGEMENT_PLAN.md`. Built: main navigation tab Change Management (New change request, Pending
approvals, Approved & scheduled, Change history, one page per change); server-enforced lifecycle
(`server/src/assurance/change-lifecycle.ts`: Draft → Submitted → Approved / Rejected / Returned → Scheduled →
Implemented → Verified / Verification failed → Closed, Cancelled); `change_targets` (several resources from OpsX's
inventory: customers, Splunk environments, servers, hosts, indexes, EC2 instances, catalog services) and
`change_events` (timeline, comments); old requests migrated (done → implemented, or verified when the linked issue
recovered); old endpoints kept as aliases. Approval no longer mutes alerts: muting is explicit, limited to chosen
checks and the window (`maintenance_windows.baseline_item_ids`). Expectation changes moved to Setup › Technical Baselines.

Verified on a throwaway stack with a temporary Splunk (test data): incomplete submit names what is missing; draft →
submit; the requester can't approve own request; target and timeline recorded. Unit tests for the lifecycle.
Not yet done: screenshots of the new pages, the full approve → implement path with a second user (next session).
