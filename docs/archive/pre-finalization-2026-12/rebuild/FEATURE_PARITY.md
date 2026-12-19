# Feature parity and gap analysis (Gate 0 revision, 2026-11-23)

Owner direction (23 Nov): **improve OpsX, don't reduce it.** Every capability of `main` and `opsx-next` gets a home in
the unified platform, a named source, and a plan. Nothing here is dropped to make the interface cleaner. This file is
the checklist a gate is measured against: a gate that removes a row's capability without the owner's written OK fails.

Sources: `main` = `0d33fee` (server code, `server/src/…`; web, `web/src/pages/…`); `next` = `opsx-next` `825bc16`
(`packages/…`, `apps/…`). Status words as in `FEATURE_REGISTER.md`: **Live** (seen working on the lab, dated),
**Built** (code + tests), **Simulated**, **Partial**, **—** (not built).

## Plan codes

| Code | Meaning | Rule |
|---|---|---|
| **Reuse** | Port the proven logic and **its tests** unchanged in behaviour; only adapt data access (tenant `withContext`), IDs and jobs | Port tests first; they must pass before the UI moves |
| **Improve** | Port the logic and tests, then change behaviour or UX for a named reason | The reason is written in the row; old tests stay, new tests added |
| **Keep** | Already built in `opsx-next` on the new foundation; keep and connect | — |
| **Merge** | Both branches built it; take the stronger part of each | Named per row |
| **Rebuild** | Re-implement because the foundation differs (jobs, tenancy, sandbox); `main`'s tests are the behavioural spec | — |
| **Planned** | Not built anywhere yet | Shown in the product as "Planned", never as working |

Gates (from `MASTER_PLAN.md`, revised in `DECISIONS_FOR_APPROVAL.md`): **G2** shared domain + SOC core port, **G3** first
SOC journey, **G4** infrastructure, changes and automation on the same case, **G5** providers, **G6** recovery and
mobility, **G7** scale and polish.

## 1. Command Center (what needs attention now)

| # | Capability | `main` | `next` | Home in unified OpsX | Plan | Gate |
|---|---|---|---|---|---|---|
| 1.1 | Shift overview: one-sentence state, KPIs with denominators | Live (`Overview.tsx`, `console.controller.ts`) | Partial (stub) | Command Center | Improve: one queue per root cause (as `aws/command-center.ts` already does) across all providers | G3 |
| 1.2 | Attention queue (problems by customer impact) | Live (Overview rows) | — | Command Center › queue | Improve: one row per case, not per alarm | G3 |
| 1.3 | Visibility / coverage per provider | Live (`console/Visibility.tsx`, `blindspots.ts`) | Partial (AWS coverage) | Command Center › Coverage and freshness | Merge | G2 |
| 1.4 | Changed since last shift | Live (`WhatChanged.tsx`, `EvidenceTimeline.tsx`) | — | Command Center + Investigations › What changed | Reuse | G3 |
| 1.5 | AWS Situation Room (computed summary, one item per root cause) | Built (`aws/command-center.ts`, `AwsCommandCenter.tsx`) | — | Folded into Command Center (provider filter = AWS) | Improve: same builder, all providers | G4 |
| 1.6 | Ctrl K search across hosts, sourcetypes, resources, cases | Built (`Palette.tsx`, `search.controller.ts`) | — | App shell, every page | Reuse | G2 |
| 1.7 | Global customer scope and time window | Built (`scope.tsx`) | Built (`session.tsx`) | App shell scope bar | Merge: `main`'s per-page "uses window / customer" rule + `next`'s tenant scope | G2 |
| 1.8 | Shift brief and forecasts (licence, disk, retention, certificate) | — (idea `docs/ideas/M3…`) | — | Command Center › Shift brief | Planned (estimates labelled as estimates) | G7 |
| 1.9 | Shift handover note | — | — (handoff docs only) | Command Center › Handover | Planned | G7 |

## 2. Investigations (a problem from first alarm to verified recovery)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 2.1 | Alarms (issues) from assurance checks, raw detail | Live (`work.controller.ts`, `Issues.tsx`, `IssueWhy.tsx`) | — | Investigations › Alarms; a case's Evidence tab | Reuse | G2 |
| 2.2 | Situations: alarms grouped by shared cause | Live (`situations.ts`, `correlate.ts`) | — | Investigations › Cases | Improve: 52 alarms in one situation (22 Nov backlog) → pattern summary + host × log-type matrix; noise rules from the 5 Nov lab run kept | G3 |
| 2.3 | Investigation views: Understand, Evidence, Investigate, Impact, Recovery | Live, UX poor (`SituationDetail.tsx`) | — | Case room tabs: Overview · Evidence · Timeline · Impact · Recovery | Improve: facts / hypotheses / unknowns, evidence inspector | G3 |
| 2.4 | Automated investigation steps (doctor-style checks with evidence) | Live (`investigate.ts`, `doctor.ts` investigation steps) | — | Case › "Checks OpsX ran" | Reuse | G3 |
| 2.5 | Read-only playbooks | Live (`playbooks.ts`, `Playbooks.tsx`) | — | Case › Next checks; Investigations › Playbooks | Reuse | G3 |
| 2.6 | Known problems (recognised patterns) | Built (`known.ts`, `Known.tsx`) | — | Case › "Looks like a known problem"; Investigations › Known problems | Reuse | G3 |
| 2.7 | Correlation of AWS changes with SOC issues; "what's different since" | Built (`aws/investigate.ts` `correlateIssues`, `compareSince`) | — | Case › Timeline (AWS lane), "correlated ≠ caused" | Reuse | G4 |
| 2.8 | AWS investigations (one per problem; security default view) | Built (`AwsInvestigation.tsx`) | — | Same case room (provider = AWS) | Improve: one case model for SOC and AWS | G4 |
| 2.9 | Impact view (what a failure can reach) | Built (`topology.ts`, Impact view) | — | Case › Impact | Reuse | G3 |
| 2.10 | Verified recovery (required healthy checks, 3 by default) | Live (31 in 7 days, 18 Nov) | — | Case › Recovery | Reuse | G3 |
| 2.11 | Delivery check "did we receive …?" with Ed25519-signed proof | Built (`delivery.ts`, `proof-signing.ts`) | — | Telemetry › Sources › Delivery check; Reports | Reuse (key from the `next` keyring) | G3 |
| 2.12 | Maintenance windows, notes on issues | Built (migration `situations_maintenance`) | — | Case › Notes; Customer › Maintenance | Reuse | G3 |
| 2.13 | Slack notification per situation (one message per cause, onboarding customers never alerted) | Built (`notify.ts`) | — | Case › Notify; Administration › Notifications | Reuse | G3 |
| 2.14 | Case export (printable proof) | Built (investigation print) | Built (evidence export) | Case › Export proof | Merge | G3 |
| 2.15 | Situation actions: acknowledge, assign to a person, split, merge, confirm the cause | Live (`situations.controller.ts` split / merge / cause / assign, `SituationDetail.tsx`) | — | Case › Work on it | Improve: "same problem as" suggests only related cases (live: unrelated ones offered) | G3 |

## 3. Customers & Services (what we promised, what is configured, what we observe)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 3.1 | Customers, timezone ("day starts in") | Live (`Customers.tsx`, `catalog.controller.ts`) | Built (tenants) | Customers › list; Customer 360° | Merge: `next` tenants + `main` fields | G2 |
| 3.2 | Service catalog, packages, agreements, requirement confirmations | Built (`service_catalog` migration, `service.controller.ts`) | — | Customer 360° › Services & agreements | Reuse | G2 |
| 3.3 | Discovery → approved baseline (expected hosts × log types, levels) | Live (`baseline.ts`, `discovery.ts`, `Baselines.tsx`, `LevelEditor.tsx`) | — | Customer 360° › Expected (approve / edit levels) | Reuse | G2 |
| 3.4 | Expected vs configured vs observed per service | Partial (baseline vs observed) | — | Customer 360° › main table | Improve: add the "configured" column from Splunk inputs/indexes and AWS settings | G2 |
| 3.5 | 5-minute assurance checks, status rules, staleness | Live (`checks.ts`, `states.ts`, `runner.ts`; 150 checks) | — | Runs in the background; shown everywhere as status + evidence | Reuse + Rebuild runner as a Temporal schedule | G2 |
| 3.6 | Telemetry sources (cards, table, drawer, source detail) | Live (`Telemetry.tsx`, `SourceDetail.tsx`) | — | Customer 360° › Telemetry; Infrastructure › Splunk › Sources | Reuse | G2 |
| 3.7 | Host × log-type matrix | Live (`TelemetryViews.tsx`) | — | Customer 360° › Telemetry; case Evidence | Improve: filled / outlined / dotted cells + legend (design system) | G3 |
| 3.8 | Reporting history (when sources stopped) | Live | — | Customer 360° › Telemetry › History; case Timeline | Reuse | G3 |
| 3.9 | Blind spots (what OpsX can't verify, why, fix) | Live (`blindspots.ts`) | Partial (AWS denial causes) | Customer 360° › Blind spots; Command Center coverage | Merge | G2 |
| 3.10 | Volume & quality, indexing delay | Built (`VolumeQuality.tsx`) | — | Customer 360° › Telemetry › Volume | Reuse | G3 |
| 3.11 | Log-type learning (expected rhythm, pauses) | Live (`logtypes.test.ts`) | — | Customer 360° › Expected | Reuse | G2 |
| 3.12 | Ingestion vs licence allowance, all customers | Live (`Ingestion.tsx`, `splunk-reads.ts`) | — | Customers › Ingestion & licensing | Reuse | G2 |
| 3.13 | One customer's ingestion analysis, "why" | Live (`LicenceView.tsx`, `Why.tsx`) | — | Customer 360° › Ingestion | Reuse | G2 |
| 3.14 | Capacity warnings, allowance editor | Built (`AllowanceEditor.tsx`) | — | Customers › Ingestion › Capacity | Reuse | G2 |
| 3.15 | AWS accounts ↔ customers (many-to-many), tag rules, Organizations suggestions | Built (`tag-rules.ts`, `collectors/org.ts`) | Partial (account per tenant) | Customer 360° › Cloud accounts; Administration › Tag rules | Reuse | G4 |
| 3.16 | Customer topology tab | Built (same component as Topology) | — | Customer 360° › Architecture | Reuse | G4 |
| 3.17 | Customer reliability scorecard, evidence pack | — (roadmap R6) | — | Customer 360° › Evidence | Planned | G7 |
| 3.18 | Customer onboarding: shadow mode (no alerts) → doctor → discovery → shadow observation → go live | Live (`Setup.tsx` Onboarding, `service.controller.ts` `onboarding/:customerId`) | — | Customers › Onboarding (stepper) | Reuse | G2 |
| 3.19 | Baseline governance: exceptions, ignore, per-expectation history, visibility approval | Live (`assurance.controller.ts` `baseline/:id/exception`, `ignore`, `history`, `visibility/approve`) | — | Customer 360° › Expected | Reuse | G2 |

## 4. Infrastructure & Cloud (every environment, one place)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 4.1 | Splunk environments and server pages (health detail) | Live (`Environments.tsx`, `Infrastructure.tsx`) | — | Infrastructure › Splunk › Environments; Resource 360° (Splunk server) | Reuse | G2 |
| 4.2 | Splunk diagnostics: splunkd.log patterns | Built (`splunkd-patterns.ts`, `SplunkLogs.tsx`) | — | Resource 360° (Splunk) › Diagnostics | Reuse | G3 |
| 4.3 | Scheduled search execution health (skipped, late, failed) | Built (`cron.ts`, `Searches.tsx`) | — | Infrastructure › Splunk › Scheduled searches; case evidence | Reuse | G3 |
| 4.4 | Forwarders | Built (`Forwarders.tsx`) | — | Infrastructure › Splunk › Forwarders; data-path diagram | Reuse | G3 |
| 4.5 | Server performance (CPU, IOWait, disk, estimates labelled) | Built (`facts.ts`, `forecast.ts`) | — | Resource 360° › Health | Reuse | G3 |
| 4.6 | Splunk topology: architecture, telemetry flow, impact, dependencies | Built (`topology-model.ts`, `topology/Canvas.tsx`) | — | Infrastructure › Topology (one diagram, provider layers) | Improve: one diagram for Splunk + AWS | G4 |
| 4.7 | AWS connection, doctor, denial causes, least-privilege policy generator | Live (`client.ts`, `doctor.ts`, `denial.ts`, `policy.ts`) | Built (`packages/aws`) | Administration › Connections › AWS | Merge: `next` ledger + external ID; `main` default-chain mode (see `INTEGRATION_TRANSITION.md`) | G2 |
| 4.8 | Collectors: EC2, network, ELB, ASG, RDS, Lambda, S3, IAM, findings, trails, Config, KMS, WAF | Live (~30) | Built (36, ported) | Background; Infrastructure › AWS › Explorer | Keep (`next`) | G4 |
| 4.9 | Stage C collectors: ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront, API Gateway | Built (`collectors/apps.ts`) | — | Infrastructure › AWS › Explorer | Reuse | G4 |
| 4.10 | API call ledger, budgets, adaptive Region polling | Partial (CE cap) | Built | Administration › Usage & budgets | Keep | G4 |
| 4.11 | Accounts & Regions map | Built (`AwsRegions.tsx`) | — | Infrastructure › AWS › Regions | Reuse (fix the case-only filename clash R3) | G4 |
| 4.12 | Resource Explorer, coverage, resource drawer, type labels | Live (`AwsDiscovery.tsx`) | Built (explorer) | Infrastructure › AWS › Explorer | Merge | G4 |
| 4.13 | Resource 360° (health, exposure, backups, cost, dependencies, changes, operate) | Built (`resource360.ts`, `AwsResourceWorkspace.tsx`) | Partial (resource page) | Resource 360° | Merge: `main` builder + `next` page and operations | G4 |
| 4.14 | CloudWatch alarms, metrics with freshness, AWS Health events | Live (`collectors/monitoring.ts`) | Built | Resource 360° › Health; case evidence | Keep | G4 |
| 4.15 | AWS Config history (on demand) | Built (`config-history.ts`) | — | Resource 360° › Changes | Reuse | G4 |
| 4.16 | CloudTrail change detection, timeline | Live (`cloudtrail.ts`) | Built | Resource 360° › Changes; case Timeline; Reports › Activity | Keep | G4 |
| 4.17 | Cost & optimization: breakdown, increases explained, reconciliation, budgets | Live ($102.50 of $100, 18 Nov) | Built | Infrastructure › AWS › Cost; Customer 360° › Cost | Merge: `main`'s `explainIncreases`, `reconcile` + `next` ledger | G4 |
| 4.18 | Security & IAM: exposure indicators, security changes, network access | Live ("SSH open on 3 instances", 18 Nov) | Built (`exposure.ts`) | Infrastructure › AWS › Security; Resource 360° › Exposure | Merge: `security-changes.ts` from `main` | G4 |
| 4.19 | AWS architecture diagram with official icons, saved layouts | Live (`awsLayout.ts`, `topology_layouts`) | Built (simpler drawing) | Infrastructure › Topology | Improve: `main`'s layout on `next`'s builder | G4 |
| 4.20 | EC2 / EBS views, instance charts | Live (`reads.ts`) | Built | Resource 360° | Keep | G4 |
| 4.21 | AWS conditions → OpsX issues (`aws-checks.ts`) | Built | — | Same alarm / case model | Reuse | G4 |
| 4.22 | `opsxctl aws-check` self-test | Built (`selftest.ts`) | Built (doctor) | CLI | Merge | G4 |
| 4.23 | Splunk Cloud adapter | — | — | Same Infrastructure / Customer pages, provider = Splunk Cloud | Planned (Admin Config Service + REST; no OS access) | G5 |
| 4.24 | Microsoft Sentinel / Azure adapter | — | — | Same pages, provider = Sentinel / Azure | Planned (Log Analytics + Sentinel APIs, delegated access) | G5 |
| 4.25 | On-prem servers (OS facts) | Partial (SSH / SSM for commands only) | — | Resource 360° (server) | Planned (agent, Phase 4d) | G6 |
| 4.26 | Topology editing: shared components, links, vocabulary, saved layouts per view | Live (`topology.controller.ts` nodes / links / layout / vocabulary) | — | Infrastructure › Topology › Edit | Reuse | G4 |
| 4.27 | Splunk configuration files, btool effective settings, pending changes, approved editing + rollback | Built 29 Nov (`SplunkConfig.tsx`, `splunk-config/*`, reader `deploy/splunk-config/*`, ADR-0014) | — | Platforms › Configuration (Explorer, Effective, Access) | New (Phase 4); P4.4 editing built; lab verification next | P4 |
| 4.28 | Server File Explorer: any registered Linux server, read-only, from / | Built 29 Nov (`ServerFiles.tsx`, `server-files/*`, agent `deploy/server-files/*`, ADR-0015) | — | Platforms › Server files (Explorer, Access) | New (owner request) | P4 |

## 5. Changes & Automation (do something safely, prove it)

V3 (25 Nov): these rows now live in two workspaces. **Automation Studio** has workflows, runs and approvals,
playbooks, servers, commands and API integrations. **Operations** has change requests, scheduled changes, AWS
operations, change history and the activity log. Rows 5.19–5.23 are the owner's automation requirements.

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 5.1 | Operations catalog T1: start, stop, reboot, tags, snapshot, image; resize | Live (2 operations ran) | Built | Resource 360° › Operate; Changes › Operations | Keep (`next`: matrix floor, requester ≠ approver in DB, kill switch, lock, state hash, read-back) | G4 |
| 5.2 | Modify actions: EBS modify/attach/detach, security-group rules (internet = critical) | Built (`actions-modify.ts`) | — | Same operation engine | Reuse into `packages/operations` | G4 |
| 5.3 | Recovery actions: restore test, copies, AMI share | Built (`actions-recovery.ts`) | — | Backup & Recovery; same engine | Reuse | G6 |
| 5.4 | CloudFormation change set + execute | Built (`actions-stack.ts`) | — | Same engine, tier Modify | Reuse | G4 |
| 5.5 | Operation policies (allow / approve / deny), global pause | Built | Built (+ D9 matrix floor) | Changes › Policies | Keep (`next`) | G4 |
| 5.6 | MFA step-up for critical approvals | Built | Partial | Approval drawer | Reuse | G4 |
| 5.7 | Operator roles per tier, IAM JSON for the change role | Built | Built (templates) | Administration › Connections › AWS change access | Merge; **role / session name clash, see `INTEGRATION_TRANSITION.md` §4** | G4 |
| 5.8 | Change Management: request, approve (incl. email links), implement, verify, history, retention | Built (6 `change-*` test files) | — | Changes › Change requests; "Request change" from a case or resource | Reuse; link operations and changes to one record | G4 |
| 5.9 | Change evidence: files, before/after, verification with healthy checks | Built (`change-evidence`, `change-verify.ts`) | — | Change › Evidence | Reuse | G4 |
| 5.10 | Approval by email from personal mailboxes (OAuth) | Built (`mail-oauth.ts`) | — | Change approval; Administration › Mail | Reuse | G4 |
| 5.11 | Workflow Studio: graphs, versions, runs, loops, data nodes | Built (`workflows/`) | — | Changes & Automation › Workflows | Rebuild runner on Temporal; keep node registry, graph, expressions and their tests | G4 |
| 5.12 | Sandboxed code nodes | Built (`code.ts`) | — | Workflows | Reuse with a security review | G4 |
| 5.13 | Workflow governance: approvals, findings, settings | Built (`workflow_governance`) | — | Workflows › Approvals & activity | Reuse; approvals share the operation approval model | G4 |
| 5.14 | Servers & access (SSH / SSM), allowed commands (shell-free tokenizer) | Built (`execution/`) | — | Automation › Access (Servers & access, Allowed commands, API integrations) | Reuse; remote command = an operation (preview → approval → once → read back) | G4 |
| 5.15 | API integrations (HTTP packages) | Built (`http-api.ts`, `integrations.ts`) | — | Workflows › API integrations | Reuse | G4 |
| 5.16 | Splunk / AWS / OpsX workflow nodes (safe SPL) | Built (`nodes/splunk.ts`, `aws.ts`, `opsx.ts`, `spl.ts`) | — | Workflows | Reuse | G4 |
| 5.17 | Durable execution (survives restarts) | Partial (in-memory timers) | Built (Temporal, kill-tested) | Everywhere | Keep | G2 |
| 5.18 | Change notifications: recipients, preview, send by email or Slack, message log, channel status | Built (`change-channels.controller.ts`, `ChangeNotify.tsx`) | — | Changes › Change request › Notify | Reuse (no Slack or email channel is configured in the lab today) | G4 |
| 5.19 | **Actions in place:** suggested playbook or workflow, approval request, run and recovery check from Command Center, Investigations, Customer 360°, Resource 360°, telemetry and cloud pages | Partial (playbook dry run on an alarm; Stop/Reboot in Resource 360°) | — | Every workspace (V3 rule, owner 25 Nov) | Improve: V3 milestones 3–6. Only where the integration and permission exist | V3 |
| 5.20 | Bulk actions across selected resources, with safeguards (preview of every target, approval, limit, stop on first failure) | Partial (workflow target sets with preview) | — | Operations; Infrastructure & Cloud | Improve: through the operation engine only | V3 |
| 5.21 | Scheduled operations and recurring jobs, with failures and recovery visible | Partial (scheduled changes; workflow schedule triggers; worker jobs on Platform health) | Built (Temporal schedules) | Operations › Scheduled; Automation Studio | Improve | V3 |
| 5.22 | Operational history per customer and per resource (changes, operations, runs, alarms in one timeline) | Partial (activity log, change history, Resource 360° changes) | — | Customer 360°; Resource 360° | Improve | V3 |
| 5.23 | Automation status on the Command Center: approvals waiting, failed runs, recent runs | — | — | Command Center | **Built in V3** (25 Nov, read only) | V3 |

## 6. Backup & Recovery (backed up ≠ recoverable)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 6.1 | AWS protection view (snapshots, AWS Backup), "proven recoverable" | Live (0 of 3 volumes proven, 18 Nov) | — | Backup & Recovery › Protection; Resource 360° › Backups | Reuse | G6 |
| 6.2 | Restore tests (EBS) recorded | Built (`operator.ts`, `restore_tests`) | — | Backup & Recovery › Restore tests | Reuse on the operation engine | G6 |
| 6.3 | Recovery plans and drills (RPO / RTO measured) | Built (`planning.ts`, `recovery_plans`, `recovery_drills`) | — | Backup & Recovery › DR plans | Reuse | G6 |
| 6.4 | Templates from a discovered VPC, diff, clone plans, portability assessment | Built (`templates.ts`, `planning.ts`) | — | Backup & Recovery › Templates & migration | Reuse | G6 |
| 6.5 | Encrypted, signed, chunked recovery points; integrity check; copy; download | — | Built, Simulated (`packages/backup`) | Backup & Recovery › Recovery points | Keep | G6 |
| 6.6 | App-consistent Splunk backup (SSM channel) | — | — | Backup & Recovery | Planned (Phase 4b) | G6 |
| 6.7 | Restore rehearsal to an isolated instance | Partial (EBS restore test) | — | Backup & Recovery | Planned (4c) | G6 |
| 6.8 | Cross-OS Splunk migration and rollback | — | — | Backup & Recovery › Migration | Planned (5) | G6 |
| 6.9 | OpsX's own backup (`opsxctl backup`) | Built | Built | CLI; Administration › Platform | Keep | G2 |

## 7. Reports & Evidence (proof for a period)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 7.1 | Period reports (coverage, ingestion, AWS), CSV | Built (`reports.controller.ts`, `Reports.tsx`) | — | Reports › Period reports | Reuse | G3 |
| 7.2 | KPIs and snapshots | Built (`kpis.ts`, `Kpis.tsx`) | — | Reports › KPIs | Reuse | G3 |
| 7.3 | Activity Log: audit + CloudTrail + config diffs + workflows, hash-chained, 365 days, verify, export | Live (`activity/ingest.ts`) | Built (evidence chain per tenant + org) | Reports › Activity & evidence | Merge: `main`'s sources + approved-change matching into `next`'s chain | G2 |
| 7.4 | `opsxctl activity-verify` | Built | Built (verifier) | CLI | Merge | G2 |
| 7.5 | Change history report | Built | — | Reports; Changes › Change requests (History filter) | Reuse | G4 |
| 7.6 | Signed delivery proofs, public key endpoint | Built | — | Reports › Proofs | Reuse | G3 |
| 7.7 | Customer-facing monthly service report; daily internal report; host-not-reporting and operational-health reports | Live (`Reports.tsx` 8 report types, `reports.controller.ts` service / hosts / gaps / operations, `views.controller.ts` reports/daily) | — | Reports › Service reports | Reuse | G3 |

## 8. Administration (connections, people, platform)

| # | Capability | `main` | `next` | Home | Plan | Gate |
|---|---|---|---|---|---|---|
| 8.1 | Connections + Connection Doctor (DNS, network, TLS, auth, permissions) | Live | Partial (AWS doctor) | Administration › Connections | Merge (see `INTEGRATION_TRANSITION.md`) | G2 |
| 8.2 | Splunk connector: REST 8089, token, read-only capability check, pinned certificate | Live | — | Administration › Connections › Splunk | Reuse (`connectors/http.ts`, `splunk.ts`, `splunk-reads.ts` with tests) | G2 |
| 8.3 | Secrets sealed, never returned or logged | Live (one master key) | Built (keyring with key IDs, rotation) | Everywhere | Keep (`next`); re-enter secrets, never copy keys | G2 |
| 8.4 | Sign-in, MFA, sessions, CSRF | Live | Built | Sign-in | Keep | — |
| 8.5 | Users and roles | Partial (one global role) | Built (6 roles, per tenant) | Administration › Users | Keep | — |
| 8.6 | Tenant isolation | — | Built (forced RLS) | Everywhere | Keep | — |
| 8.7 | Notifications (Slack webhook, email) | Built | — | Administration › Notifications | Reuse | G3 |
| 8.8 | Personal mail accounts (OAuth) | Built | — | My account | Reuse | G4 |
| 8.9 | Audit log, platform health, worker heartbeat | Built | Built (evidence, status) | Administration › Platform | Merge | G2 |
| 8.10 | Lab runner (BOTSv3 replay scenarios) | Live (lab only) | — | Administration › Lab (labelled lab) | Reuse (live: every scenario shows Failed, last run 19–25 days ago; check before relying on them) | G2 |
| 8.11 | Install CLI (`opsxctl` init, start, status, logs, backup) | Built | Built | CLI | Keep (`next`) + `main`'s `aws-check`, `activity-verify` | G2 |
| 8.12 | Mail apps for sending (Microsoft 365 / Google app registration, admin) | Built (`mail-accounts.controller.ts` `admin/mail-apps`, `MailAccounts.tsx`) | — | Administration › Email sign-in | Reuse | G4 |
| 8.13 | First-run setup wizard, forced password change, MFA enrolment | Live (`auth.controller.ts` setup / mfa, `AuthPages.tsx`) | Built (sign-in, TOTP) | Sign-in flow | Merge | G2 |

## 9. Deliberately out of scope (both branches)

| Capability | Why |
|---|---|
| Detection-rule correctness (are correlation searches right?) | Belongs to the detection team; OpsX checks only that scheduled searches **run** (`main` ROADMAP §5) |
| Fixing customer systems automatically; acting as a SIEM or ticketing tool | `main` ROADMAP §5 |

## 10. Count

121 capabilities: 116 counted on 23 Nov, plus 5 automation requirements from the owner on 25 Nov (5.19–5.23).
The 116 were 108 in the first revision, plus 8 found by walking the live platform on 23 Nov: 2.15, 3.18, 3.19,
4.26, 5.18, 7.7, 8.12, 8.13, see `PLATFORM_EXPLORATION.md`. The table below still counts the 116; the 5 new
rows are 4 "Improve" and 1 "Built in V3".

| Plan | Rows |
|---|---|
| Reuse | 63 |
| Merge | 17 |
| Keep | 15 |
| Improve | 11 |
| Planned | 9 |
| Rebuild | 1 (plus the check runner and workflow runner, rebuilt as Temporal schedules inside Reuse rows) |

## 11a. Full-platform prototype (23 Nov, later)

The 7 boards below are replaced by one connected prototype: https://claude.ai/artifact/MSwiV3FNxPustUZc1RCUDV
(source `prototype/`). It has the 8 workspaces with 30 pages and their tabs, built on lab data captured from the
running OpsX on 23 Nov 2026 at 20:37 UTC. Every user-facing row above has a screen in it. Shown only as a summary,
an empty state or a "Not captured" note (the screen exists, its detail is not yet drawn): Workflow Studio editor
canvas (5.11), change request detail and evidence pages (5.8, 5.9), known problems (2.6), topology editing (4.26),
AWS architecture diagram and Regions map graphic (4.11, 4.19), Resource 360° for non-EC2 types (4.13), Splunk
diagnostics patterns (4.2), templates and clone plans (6.4). Platform-only rows (CLI, tenancy, durable jobs) have no
screen of their own.

## 11. Prototype coverage of the 7 boards (owner review, 23 Nov)

Every row has a home in the navigation and the Platform map board. **55 of 108 are drawn on a board**; 53 are placed
only. The Platform map marks each (● drawn, ○ placed only).

| Workspace | Drawn / total | Drawn on | Not yet drawn (user-facing) |
|---|---|---|---|
| Command Center | 7 / 9 | 1 | 1.8 shift brief, 1.9 handover (both planned) |
| Investigations | 12 / 14 | 2 | 2.8 AWS investigation in the case room, 2.11 delivery check |
| Customers & Services | 13 / 17 | 2, 3 | 3.10 volume & quality, 3.14 capacity, 3.16 customer topology, 3.17 scorecard |
| Infrastructure & Cloud | 13 / 25 | 1, 4, 5 | 4.2 diagnostics, 4.3 scheduled searches, 4.4 forwarders, 4.6 / 4.19 topology, 4.9 / 4.12 explorer, 4.11 regions |
| Changes & Automation | 3 / 17 | 4, 5 | 5.8–5.10 Change Management, 5.11–5.16 Workflow Studio and remote commands, 5.2–5.4 modify / stack actions, 5.6 MFA step-up |
| Backup & Recovery | 2 / 9 | 4 | 6.3 DR plans, 6.4 templates, 6.5 recovery points, 6.6–6.8 planned |
| Reports & Evidence | 2 / 6 | 0 | 7.1 period reports, 7.2 KPIs, 7.5 change history |
| Administration | 3 / 11 | 5 | 8.5 users and roles, 8.7 notifications, 8.8 mailboxes, 8.10 lab |

Platform-only rows with no screen of their own (5.17 durable jobs, 8.4 sign-in, 8.6 tenancy, 8.11 CLI, 6.9, 7.4,
4.10, 4.21, 4.22) are counted as placed only.

Nothing in `main` or `opsx-next` is without a home. The largest work items are §2–3 (SOC core, ~19k lines with 21
test files) and §5.8–5.16 (Change Management and Workflow Studio).
