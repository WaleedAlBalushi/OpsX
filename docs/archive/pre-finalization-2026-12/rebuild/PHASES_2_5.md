# OpsX V3: future milestones, Phases 2–5 (scope and dependencies)

> **History.** The official phase list is `docs/ROADMAP.md` §5 (2 Dec 2026); it says where each requirement here went.

Recorded 28 Nov 2026 from the owner's "New Development Goals" brief. **Status: Planned. Nothing here is implemented.**
Work goes phase by phase: Phase 1 → 2 → 3 → 4 → 5. A phase starts only after the owner accepts the one before it.
**Phase 6 (Environment Portability and Disaster Recovery) is postponed.** Nothing in this file commits to how it will
be built.

Every phase follows `DEVELOPMENT_PIPELINE.md`, and the class O rules apply to every write. Every phase reuses the shared
systems below; none builds a second copy.

## Shared systems every phase must reuse

| Shared system | Where it is today | Used by |
|---|---|---|
| Resource identity (one Splunk server = one record) | Splunk environments `/infrastructure/:id` (connections), AWS resources `/aws/resource/:rowId` (`server/src/aws/inventory.ts`, `resource360.ts`), servers for remote access (`server/src/execution/inventory.ts`) | 2, 3, 4, 5 |
| Remote command execution: SSH and AWS SSM adapters, approved command rules, one command per server at a time, audited output hash | `server/src/execution/{run,adapters,commands,access}.ts`; UI Automation › Access | 2, 4 |
| Operation lifecycle: preview → policy → approval → execute → verify → audit | `server/src/operations/{policy,planning,run,store}.ts` (`decide()`, `ALWAYS_APPROVE`) | 2, 4, 5 (savings actions) |
| Change Management: requests, decisions by someone else, window, verification | `/api/changes`; UI Changes › Change requests | 2, 4 |
| Workflow approvals: role rank, nobody approves their own request | `server/src/workflows/approvals.ts` | 2, 4 |
| Audit log and activity stream | `server/src/audit.ts`, `/api/activity`; UI Settings › Audit log, Changes › Activity log | all |
| Investigations and recovery verification | situations / issues, recovery streak | 2 (evidence on a Splunk problem), 4 |
| Splunk read connector: REST, read-only token, pinned certificate, splunkd.log reads | `server/src/connectors/{splunk,splunk-reads,splunkd-log}.ts` | 2, 3, 4 |
| SPL safety helpers | `server/src/workflows/spl.ts` (`withSlot`) | 3 |
| AWS billing, Cost Explorer, budgets, cost analysis, tag rules | `server/src/aws/{billing,cost-analysis,tag-rules}.ts`, `billing.controller.ts` | 5 |
| Navigation registry, breadcrumbs, scope | `web/src/app/nav.ts`, `crumbs.tsx`, `scope.tsx` | all (new pages register here) |

## Phase 2: Splunk Control Center

**Status (30 Nov 2026): core operations Accepted on the lab** (owner ran start, stop, restart, status, logs, SSM, policies and
Admin Override). Open UX: near-real-time status and progress, and a guided set-up (`docs/DEVELOPER_HANDOVER.md` §7.2). Design: `docs/decisions/ADR-0011-splunk-service-control.md`;
set-up: `docs/runbooks/splunk-control.md`. What follows was the plan; the ADR records what was built.

**Goal:** status, start, stop, restart, version and install details, recent service logs, and the last action and its
result for each self-hosted Splunk instance. All of it lives on the Splunk server's own page.
- **Home:** the Splunk environment page (`/infrastructure/:id`) gets a "Control" view. No new sidebar entry.
- **Reuse:** execution adapters (SSM first, SSH where registered) with fixed command templates (`splunk status|start|stop|restart`,
  bounded log tails). The operations lifecycle and `ALWAYS_APPROVE` apply, with stop and restart floored at one approver
  and production at two. The change request is linked. Verification re-reads the service status *and* the Splunk REST
  health before the result is recorded.
- **Records in:** resource history, Change Management, audit, the customer's activity, and the investigation timeline
  when the action was taken from a problem.
- **Safety:** no free-text commands. Allow-listed hosts only. Exact target shown before confirming. OpsX's own critical
  dependencies are blocked unless explicitly authorized. One action per instance at a time. Timeout and unreachable
  are recorded as failed or uncertain, never success. Splunk Cloud is marked unsupported for these controls.
- **Open questions for the owner:** which lab instance may be stopped in testing; whether SSM is installed on both lab
  Splunk servers; the production approval count.

## Phase 3: Splunk Search Studio and Macros

**Status (30 Nov 2026): Implemented; lab access configured by the owner; acceptance tests not all confirmed.** Macro changes
need a separate token with `admin_all_objects` (Q10), not stored on the lab. Design: `docs/decisions/ADR-0012-splunk-search-studio.md`;
set-up: `docs/runbooks/search-studio.md`. It became its own item (Platforms › Search studio) because it outgrew one view.
What follows was the plan; the ADR records what was built.

**Goal:** saved, parameterised, reusable SPL; native macro management; the same approved search run against several
Splunk deployments, with results kept separate per environment.
- **Home:** Platforms › Splunk › a new "Search" view (a new item if it outgrows a view). Investigations link to saved
  searches.
- **Reuse:** the Splunk connector (search jobs, cancel), Splunk's REST endpoints for saved searches and macros
  (verify against Splunk docs before building), and SPL safety (`withSlot`) for parameter substitution.
- **Rules:** native Splunk macros keep Splunk's ownership and permissions. OpsX-only shortcuts are labelled as such.
  Every run records the target, time range, query or macro version, state, count, duration, errors and freshness.
  Timeouts, concurrency and result limits apply. Dangerous commands are blocked by role and policy. No confusing this
  with Splunk federated search.
- **Depends on:** Phase 1's registry, and per-target permission checks (a new permission, separate from viewing).

## Phase 4: Splunk Configuration Explorer and change management

**Status (29 Nov 2026): read-only.** Splunk Configuration Explorer, effective configuration and the Server File Explorer are built
and running on the lab (opsx-splunk-01); acceptance checks are still open. Controlled editing (P4.4) is built but **deferred and
switched off** by the owner's decision; it is not part of Phase 4's acceptance. Design:
`docs/decisions/ADR-0014-splunk-config-explorer.md`; set-up: `docs/runbooks/splunk-config.md`. Own item: Platforms ›
Configuration (Explorer, Effective, Changes, Access). Links, setting meanings, service state, related logs, evidence and the
customer filter are built (`df0359b`, `7400400`) but not lab-verified; browser tests dropped (Q13). **Open:** reinstall the
readers, the acceptance list, and the owner's request to combine both explorers into one customer-based workspace
(Customer → Server → Files → Configuration / Diagnostics / Evidence; handover §7.1).
Architecture change (owner, 29 Nov): a general **Server File Explorer** for any registered server (ADR-0015), a separate
read-only agent (`opsx-fsread`, unprivileged user, configurable scope, protected files). The Splunk explorer is one mode of
the same UI; btool, effective configuration and editing stay Splunk-only.

**Goal:** browse approved Splunk directories and files read-only, then show effective configuration (`btool`) separately
from what is on disk and what the running service uses. Later, approved edits with diff, validation, change request,
backup, apply, verify and rollback.
- **Home:** the Splunk environment page, as a "Configuration" view.
- **Reuse:** execution adapters with read-only templates first (list, stat, bounded read, `btool … list --debug`); the
  change and operation lifecycle for writes.
- **Safety:** path and file-type allow-lists. No traversal or symlink escape. Secrets masked (`passwords.conf`,
  `server.conf` sslPassword…). Indexed data and internal databases are never editable. Writes only after a version
  check, and applied atomically. Every sensitive read and every write is audited.
- **Order:** read-only first, verified on the lab. Editing only after the owner accepts read-only.

## Phase 5: Cloud Financial Intelligence

**Status (30 Nov): Implemented, not lab-verified.** Started on the owner's go-ahead. Design, review of Phases 1–4 and
owner decisions: `PHASE5_DESIGN.md`; progress row P5 in `V3_PROGRESS.md`; decisions Q15–Q18 and lab checks R25 in
`OPEN_ISSUES.md`.

**Goal:** actual charges, credits applied, *verified* remaining credits and their expiry, budget, forecast (labelled as
an estimate), estimated payable amount, trends, drill-downs (account, region, service, resource, usage type, period,
customer, shared), evidence for an increase, customer attribution by explicit rules, and savings with stated
assumptions.
- **Home:** Platforms › AWS › Cost, rebuilt (the item stays where it is).
- **Reuse:** `billing.ts`, `cost-analysis.ts`, Cost Explorer reads, budgets, `tag-rules.ts`, and customer-resource links
  from the inventory.
- **Rules:** budget remaining, credit remaining and cash owed are three different numbers and never shown as one. A
  credit balance AWS doesn't return is shown as "unavailable". Estimated and final billing data are kept apart. Reporting
  delay is shown. Shared and unattributed costs are shown honestly. AWS cost is not what the customer is billed.
- **Before more polling:** check what extra Cost Explorer API calls cost (paid per request) and agree a collection
  frequency with the owner.

## Phase 6: Environment Portability and Disaster Recovery

**Postponed by the owner.** Do not start it and make no architectural commitments. Discuss separately.
