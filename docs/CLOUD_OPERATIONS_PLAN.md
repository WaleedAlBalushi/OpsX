# Cloud Operations: management, backup, cloning, recovery, migration, Activity Log

Status: **accepted by the owner 2026-11-16** (all §8 answers: yes). Phases 1–5 built (2026-11-16): Activity Log, Control Center (routine, modify, build tiers), Backup & Recovery, templates and cloning, DR plans, portability assessment. Nothing has written to a real AWS account yet: live checks next (ROADMAP).
Decision record: [ADR-0010](decisions/ADR-0010-external-change-operations.md) (Accepted).

Goal: an engineer opens OpsX, understands the environment, performs authorized operations and sees a complete,
honest history, for about 90% of the routine cloud work we actually do. It does not try to copy the AWS Console.

## 1. What exists and is reused (not rebuilt)

| Need | Already in OpsX | File | Reuse |
|---|---|---|---|
| Resource, account and Region identity | Discovery store, coverage, Resource 360°, blast radius | `aws/discovery.ts`, `aws/resource360.ts` | Targets for every operation; refresh after each operation |
| Current state and read-back | Collectors with targeted re-read (`aws_refresh_requests`) | `aws/collectors/*`, `aws/scheduler.ts` | Verification step = targeted re-read, never "API said OK" |
| OpsX audit trail | `audit_log`, append-only by DB trigger, 112 call sites | `audit.ts`, migration `foundation` | Source A of the Activity Log |
| AWS activity outside OpsX | CloudTrail write management events, normalized actor, 90 days | `aws/cloudtrail.ts`, `aws_cloudtrail_events` | Source B |
| Confirmed configuration changes | Before/after diffs (180 days), AWS Config history | `aws_resource_changes`, `aws/config-history.ts` | Source C. An API call and a confirmed change stay distinct |
| Approval | Workflow approvals: role rank, expiry, no self-approval (DB check) | `workflows/approvals.ts` | Same approval engine for operations |
| Planned change with proof | Change Management: AWS resources as targets, verification conditions on fresh evidence | `assurance/change-*.ts` | An operation can reference a change; the change's verification stays |
| Separate credentials per class | Execution connections (SSH, SSM) separate from monitoring; allow-list; one command per server; output hash in audit | `execution/*` | Same pattern for a new **change connection** |
| Cross-account AWS access | `assume_role` with external ID, no stored keys | `aws/client.ts` | The change role is assumed the same way, as a different role |
| Separate process | `workflow-runner`, `aws-collector` already separate from the worker | `workflow-runner.ts`, `aws-collector.ts` | New `operator` process; monitoring never waits on it |
| Policy generation | Least-privilege policy built from the collector registry | `aws/policy.ts` | Change-role policy built from the operation catalog |
| Backup visibility | AWS Backup plans and vaults are already read | `aws/collectors/apps.ts` | Starting point of Backup & Recovery |
| Cost context | Cost Explorer reads, cost analysis | `aws/billing.ts`, `cost-analysis.ts` | Cost line in previews (estimate, labelled) |
| Boundary | ADR-0009: class 3 "external change" is disabled until ADR-0010 | `docs/decisions/ADR-0009-*` | This plan is the input to ADR-0010 |

## 2. What is missing

1. **ADR-0010 + security review.** The rule that lets class 3 exist at all.
2. **Change connection** (`aws_change`): a second IAM role per account, assumed only by the operator process.
3. **Operation catalog.** One typed entry per supported action: inputs, preconditions, risk, required IAM actions,
   the verification read, and the cost note. There is no generic "call any AWS API".
4. **Operation policy.** Who may run which action, where (role, customer, account, Region, resource type, environment
   tag, risk). Its answer is *deny*, *allow* or *allow after approval*. Authorization and approval are separate.
5. **Operations table + operator process.** States: requested → approved → prechecked → executing → verifying →
   `succeeded` / `failed` / `partial` / `unknown`. Each operation has an idempotency key and a per-resource lock.
6. **Activity Log.** One normalized, append-only, hash-chained store fed by every source, with correlation, search
   and export. Today the sources sit in four separate places (Admin › Audit, Workflow activity, AWS Changes,
   resource changes).
7. **Backups, templates, cloning, DR, migration.** New: recovery-point reads, restore tests, an IaC generator,
   cross-account copy with KMS, recovery plans, and provider adapters.

## 3. Architecture

```
Resource 360° · Resources (bulk) · Backup & Recovery · Templates & Migration · Workflow Studio node · opsxctl
                                    │  one API: POST /api/operations
                                    ▼
      Operation catalog ──► Policy (authorize) ──► Approval if required (existing engine)
                                    │
                                    ▼  operations table (queued)
                ┌───────────────────────── operator process ─────────────────────────┐
                │ precheck: target unchanged since preview (state hash), locks free   │
                │ execute: assume change role (session name = operation id)           │
                │ verify: targeted re-read until the expected state or a timeout       │
                │ result: succeeded / failed / partial / unknown + evidence           │
                └─────────────────────────────────────────────────────────────────────┘
                                    │
          Activity Log ◄── audit_log · CloudTrail (matched by session name) · resource changes · workflows
                                    │
          Discovery refresh → Topology, Cost, Security, assurance checks show the new state
```

- **One path for everyone.** Backup, restore, clone and DR steps are operations (or ordered groups of them), so
  they share the same authorization, approval, execution, verification and log. A workflow node calls the same API;
  it can't bypass it.
- **Independence.** The worker, the aws-collector and the monitoring checks never import the operator. A stuck
  migration can only block the operator's own queue. Long jobs (AMI copy, restore) are polled, not held open.
- **Correlation.** The change role session name and the session tag carry the operation id. The matching CloudTrail
  event therefore links back to the OpsX operation. A write event from someone else with no OpsX operation is shown
  as **"no matching OpsX record"**, never as "unauthorized".
- **IaC.** Templates and cloning use **CloudFormation** for AWS-to-AWS. Its change sets give the preview, it has
  built-in drift detection and rollback, and there is no state file to protect. OpenTofu is revisited in Phase 5,
  where multi-cloud needs one tool across providers.

## 4. Security model

| | Monitoring (today) | Execution (today) | Change (new) |
|---|---|---|---|
| Purpose | Collect, discover | Approved diagnostic commands | Modify infrastructure |
| AWS identity | `OpsX-EC2-Role` read-only | SSM / SSH connection | `OpsX-Operator-<tier>` role per account, assumed with an external ID |
| Used by | aws-collector, worker | workflow-runner | operator only |
| Default | On | Off until set up | **Off**: an admin creates it, per account and tier |

- **Tiers keep blast radius small.** Each tier is its own role, and its policy is generated from the catalog:
  - T1 routine: start, stop, reboot, tags, create snapshot or AMI.
  - T2 modify: instance type, volumes, security-group rules.
  - T3 create/delete: instances, networks, backups, restore.
  - IAM changes are a separate role that is not offered by default.

  The read-only role is never widened.
- **Authorization** = OpsX role ∧ customer scope ∧ connection tier ∧ policy rule for (action, resource type, account,
  Region, environment). Restart does not imply delete or IAM. Default: deny.
- **Approval** is a separate rule (by risk, environment or customer). Critical actions need:
  - two people, never the requester;
  - MFA re-check at the moment of approval;
  - typing the resource name;
  - a re-run of the preview just before execution.

  Critical actions are: delete infrastructure or backups, privileged IAM, opening a service to `0.0.0.0/0`,
  disabling CloudTrail, logging or security controls, replacing production, and DR failover.
- **Execution safety:**
  - idempotency key (AWS `ClientToken` where supported);
  - per-resource lock;
  - a timeout per action;
  - safe retry only for idempotent calls;
  - a `partial` state with recovery guidance for multi-step jobs.
- **Kill switch:** an admin can pause all operations in one action. Running steps finish their current call, and
  nothing new starts.
- **Secrets:** never in templates, clone packages or logs. Templates reference Secrets Manager or SSM parameter
  names only. CloudTrail request parameters are kept only for write events and through a field allow-list
  (user data, passwords and keys are dropped).
- **Audit protection:** the Activity Log is append-only (trigger, like `audit_log`) plus a hash chain. A
  `opsxctl activity verify` command checks the chain, and export can include the chain head.

## 5. UI placement

| Capability | Where | Why |
|---|---|---|
| Manage one resource | **Resource 360°**: a "Manage" action menu opens the Operation drawer (current → change → impact and cost → checks → submit → live progress → verified state), plus new Backups and Activity sections | The engineer is already there |
| Bulk / routine operations ("Cloud Control") | **Resources** tab: select rows → action | No new page for a list we already have |
| Activity Log | **New top-level menu item "Activity"** (`/activity`), not under AWS | It covers OpsX, AWS, workflows and future providers. Admin › Audit and Workflow › Activity become filtered links; the AWS Activity tab keeps its investigations and links to the filtered log |
| Backup & Recovery (DR inside it at first) | **New AWS tab** | Recovery points, last good backup, restore tests, DR plans |
| Templates, Cloning, Migration assessment | **New AWS tab "Templates & Migration"** | It moves to a top-level "Migration" area only when a second provider exists |

The existing 7 AWS tabs stay unchanged; the AWS tab bar grows to 9. Every new view has empty, loading, error,
stale and not-connected states. When no change connection exists, the view shows "Read-only: no change
connection" instead of a disabled button with no reason.

## 6. Roadmap, and how each phase is tested

| Phase | Builds | Done when (real proof) |
|---|---|---|
| **0** Design | This plan, ADR-0010 accepted, security review of the design | Owner accepts. Docs only |
| **1** Activity Log | Store, adapters (`audit_log`, CloudTrail, resource changes, workflow runs, Change Management), visibility panel (trail state, Regions not read, data events not collected), search, filters, CSV/JSON export, hash chain, deduplicated "viewed resource" events (one per user, resource and hour) | Unit tests per adapter, dedupe and chain. Live: a console change in the lab account, made by the owner, appears with the right actor in ≤ 15 min, and a denied CloudTrail read shows as a visibility gap, not as "no activity" |
| **2** Control Center | Change connection, catalog, policy, operator, Operation drawer. First actions: EC2 start/stop/reboot, tags, snapshot, AMI; then resize, EBS modify/attach/detach, security-group rules with a public-exposure guard | Only on a throwaway `t3.micro` created for the test, never on the Splunk servers without the owner's OK. Cases: API accepted but state not reached → `unknown`; concurrent operation blocked; target drifted after preview → refused; CloudTrail event matched to the operation |
| **3** Backup, Templates, Cloning | Recovery points, on-demand backups, AWS Backup plans, restore test into an isolated subnet; CloudFormation templates from discovered resources (versioned, drift); clone = template + AMIs/snapshots re-encrypted for the target account | Restore test proves the service answers, not just that the disk attached. Clone of the Splunk lab into a **second AWS account** passes Splunk health checks there, with a report listing what was manual |
| **4** Disaster Recovery | Recovery plans (ordered operations), readiness as assurance checks (copy in the second Region is fresh, template validates there), drills in an isolated network, manual failover/failback with critical approval | Drill measures the real RPO and RTO; nothing ever triggers from a health check alone |
| **5** Multi-cloud | Read-only portability assessment first (capability matrix per component), then VM migration through the providers' own services, infrastructure recreation with OpenTofu | Assessment report for the Splunk lab → Azure/GCP; one VM migrated and verified before anything broader |

Each phase: smoke test, `ponytail-review`, a security review (auth, secrets, connectors), a HISTORY row, and a
push only on OK.

## 7. Limitations (be honest)

| Straightforward | Hard | Not universally possible |
|---|---|---|
| Activity Log from what we already collect | Exact before/after for console changes (CloudTrail has the request, not always the result; Config may be off) | Seeing everything: CloudTrail Event History is 90 days of management events; data events need a paid trail |
| EC2 start/stop/reboot, tags, snapshots, AMIs | Resize (stop needed, instance-family and AZ compatibility) | One-click AWS → Azure/GCP: managed services (RDS, Lambda, IAM, VPC) must be redesigned, not copied |
| Security-group rule add/remove with guards | Cross-account copies: AMIs and snapshots encrypted with the default `aws/ebs` key can't be shared; they need a customer-managed KMS key and grants | Exporting every image: VM export has restrictions (for example some marketplace or licensed images; MEDIUM, to verify in Phase 5) |
| Backup on demand, recovery-point listing | Application-consistent backups (Splunk needs a quiesce or a clean index state, not just a disk snapshot) | Free Tier or credits in another account can't be assumed. Every preview shows cost, and paid services are never turned on automatically |
| Read-only portability assessment | CloudFormation coverage of every discovered resource type; some need manual steps (listed in the report) | Proving recovery without a restore test: "Backup completed" ≠ "Recovery verified" |
| | DR failover with stateful data (replication lag defines the real RPO) | Automatic failover safety without a tested plan; OpsX will not do it |

## 8. Owner decisions (all accepted 2026-11-16)

1. Accept ADR-0010 as written: separate change role per tier, a separate operator process, off by default.
2. Phase 1 (Activity Log, no AWS writes) first?
3. Record "viewed a resource" events, deduplicated per user, resource and hour?
4. CloudFormation for AWS templates and cloning now; OpenTofu decided at Phase 5?
5. Phase 3 needs a **second AWS account** you own (cloning target); who pays for it?
6. UI: Activity as a top-level menu item, and two new AWS tabs (Backup & Recovery, Templates & Migration)?
