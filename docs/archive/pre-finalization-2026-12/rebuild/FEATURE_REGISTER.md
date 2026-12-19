# Feature register (Gate 0, 2026-11-23)

One row per capability, rated for both implementations on the same scale. Update a row in the same change that
moves its status. Developer rule: never mark **Verified live** without the evidence column naming the live check.

| Status | Meaning |
|---|---|
| **Verified live** | Seen working on a real (lab) environment, with dated evidence |
| **Built** | Code and automated tests exist and pass; not proven on a real environment |
| **Simulated** | Works only against fixtures, fakes or a throwaway stack |
| **Partial** | Some of the capability exists; the gap is named |
| **Not built** | Nothing usable exists |
| **Unsupported** | Deliberately out of scope for now |

Sources: `main` = GitHub `main` `0d33fee` (code identical to the local copy `7c2e3e7` plus one planning doc);
live evidence for `main` comes from the read-only browser assessment of the running lab instance on **2026-11-18**
(`docs/01-repository-assessment.md`), not re-checked today. `opsx-next` = `825bc16`; it has **never run against a
real environment** (no AWS sign-in, no Splunk connected).

## SOC and Splunk (the core product)

| Capability | `main` | `opsx-next` | Target workspace | Evidence |
|---|---|---|---|---|
| Splunk connection, doctor, pinned-cert HTTPS | Verified live | Not built | Administration | `connectors/http.ts`, `splunk.ts`; lab live 18 Nov |
| Discovery → approved baseline of expected host × log type | Verified live | Not built | Customers & Services | `assurance/baseline.ts`, `discovery.ts`, tests |
| 5-min assurance checks (condition vs evidence, staleness) | Verified live | Not built | Command Center, Investigations | `checks.ts`, `states.ts` (21 assurance test files); 150 checks live |
| Alarms grouped into situations | Verified live (UX poor) | Not built | Investigations | `situations.ts`, `correlate.ts`; backlog note 22 Nov (52 alarms in one situation) |
| Investigation views (Understand, Evidence, Investigate, Impact, Recovery) | Verified live (UX poor) | Not built | Investigations | `SituationDetail.tsx`; screenshots 22 Nov |
| Read-only playbooks | Verified live | Not built | Investigations | `playbooks.ts` |
| Verified recovery (3 healthy checks) | Verified live | Not built | Investigations | 31 verified recoveries / 7 days on 18 Nov |
| Telemetry: sources, host × log-type matrix, history, blind spots | Verified live | Not built | Customers & Services, Investigations | `workspaces.ts`, `TelemetryViews.tsx` |
| Volume & quality, delivery checks | Built | Not built | Investigations | `delivery.ts` + test |
| Ingestion vs licence allowance, capacity warnings | Verified live | Not built | Customers & Services | `investigate.ts`, `splunk-reads.ts` |
| Scheduled search health | Built | Not built | Investigations | `searches.test.ts`, `cron.ts` |
| Splunk diagnostics (splunkd patterns), forwarders | Built | Not built | Infrastructure & Cloud | `splunkd-patterns.ts` + test |
| Known problems | Built | Not built | Investigations | `known.ts` + test |
| Splunk topology (architecture, flow, impact) | Built | Not built | Infrastructure & Cloud | `topology-model.ts` + test |
| Lab runner (BOTSv3 replay) | Verified live (lab only) | Not built | Administration (lab) | `lab.ts`; BOTSv3 into `opsx_aster` restored |
| KPIs and period reports | Built | Not built | Reports & Evidence | `kpis.ts` + test, `reports.controller.ts` |
| Splunk Cloud adapter | Not built | Not built | — | — |
| Microsoft Sentinel / Azure adapter | Not built | Not built | — | — |

## Platform

| Capability | `main` | `opsx-next` | Evidence |
|---|---|---|---|
| Sign-in, MFA, sessions, CSRF | Verified live | Built | both have tests; Next: integration tests incl. replay protection |
| Tenant isolation (customers see only their data) | **Not built** (global roles) | Built (PostgreSQL RLS forced, 404 for foreign IDs) | Next `tenancy.int.test.ts`, API tests |
| Role model | Partial (one global role per user) | Built (6 roles, org-wide or per tenant) | `contracts/roles.ts` |
| Durable jobs survive restarts | Partial (in-memory timers; operations claim in DB) | Built (Temporal; worker killed mid-run resumes) | Next smoke test |
| Evidence / activity hash chain | Verified live | Built (per tenant + org chain) | Next found and fixed a verifier bug for chains ≥ 10 events (22 Nov) |
| Customer scope selector across pages | Built | Built | `scope.tsx` / `session.tsx` |
| Ctrl+K search | Built | Not built | `Palette.tsx` |
| Notifications (Slack, email), mailbox OAuth | Built | Not built | `notify.ts` + test |
| Single-host install CLI | Built | Built | `opsxctl` in both |

## AWS (read)

| Capability | `main` | `opsx-next` | Evidence |
|---|---|---|---|
| Connections via AssumeRole + external ID, doctor | Verified live (1 account, 1 Region) | Built | Next: doctor tested; never reached AWS |
| Collectors (EC2, network, services, monitoring, security) | Verified live (~30) | Built (36, ported from `main`) | 39/46 checks live on 18 Nov |
| Stage C services (ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront, API GW) | Built | Not built | `collectors/apps.ts` |
| API call ledger, budgets, adaptive Region polling | Partial (Cost Explorer cap) | Built | Next ledger tests; 7-day measurement not done |
| Explorer, resource page, monitoring with freshness | Verified live | Built | |
| CloudTrail change detection | Verified live | Built | |
| Cost Intelligence | Verified live ($102.50 of $100 budget seen) | Built | |
| Security & IAM exposure | Verified live | Built (ported `exposure.ts`) | |
| Topology diagram | Verified live | Built (ported builder, simpler drawing) | `main` has the polished layout (`awsLayout.ts`) |
| AWS Command Center, Resource 360°, investigations | Built (iteration 2, awaiting review) | Partial (resource page, no investigations) | |
| Customer tag rules, Organizations suggestions | Built | Not built | `tag-rules.ts` |

## Changes and automation

| Capability | `main` | `opsx-next` | Evidence |
|---|---|---|---|
| AWS operations catalog (start/stop/reboot/tags/snapshot/image/resize) | Verified live (2 operations ran) | Built (same catalog, T1 + resize) | `main` ran a production reboot with **0 approvals** (gap G3) |
| Volume, security-group, CloudFormation, copies, AMI share actions | Built | Not built (out of Phase 3 scope) | `actions-modify.ts`, `actions-stack.ts` |
| Approval matrix with environment floor, requester ≠ approver in DB | Not built | Built | Next `policy.ts`, migration 0006 |
| Kill switch, resource lock, state-hash precheck, read-back verify | Partial (precheck + verify; pause) | Built | Next ops integration tests |
| Change Management (requests, email approvals, evidence, verification) | Built | Not built | 6 `change-*` test files |
| Workflow Studio (graphs, sandboxed code, approvals) | Built | Not built | `workflows/` |
| Remote commands (SSH/SSM allow-list, shell-free tokenizer) | Built | Not built | `execution/` |

## Backup, recovery, migration

| Capability | `main` | `opsx-next` | Evidence |
|---|---|---|---|
| AWS-level protection view, restore-test action, DR readiness, templates | Built (0 of 3 volumes proven recoverable live) | Not built | `AwsRecovery.tsx`, `planning.ts` |
| Encrypted, signed, chunked recovery points; integrity check; copy; download | Not built | Built (Simulated: fixture data on a throwaway stack) | Next `packages/backup`, tests |
| App-aware Splunk backup (SSM channel) | Not built | Not built | Phase 4b |
| Restore rehearsal to an isolated instance | Partial (EBS restore test) | Not built | Phase 4c |
| Cross-OS Splunk migration | Not built | Not built | Phase 5 |
| Agent for on-prem servers | Not built | Not built | Phase 4d |

## User experience

| Capability | `main` | `opsx-next` | Evidence |
|---|---|---|---|
| One design system | Not met (6 UI generations; redesign iteration 2 pending) | Built (shadcn/ui only) | `REDESIGN_PLAN.md` §11 |
| One canonical home per capability | Partial (`INFORMATION_ARCHITECTURE.md`, vendor-first menus) | Partial (14 areas, vendor-neutral) | |
| Shift Command Center, Investigation Room, Customer 360°, Resource 360° | Partial (pages exist, noisy) | Partial (Command Center stub, resource page) | Gate 0 prototypes |
| Phone / half-width layouts | Partial | Built (checked at 375 px on every page) | |
