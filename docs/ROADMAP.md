# OpsX · Vision, goals and status

The living plan for OpsX v2. **Update it with every milestone, new idea or decision** (same commit as the
work). Where code lives and the definition of done: [CODE_MAP.md](CODE_MAP.md); how pages are built:
[UI_GUIDE.md](UI_GUIDE.md); milestone details and history: [progress/](progress/).

_Last updated: 2026-11-16 (rebuild/v2 merged into main; repo cleaned; history moved to progress/HISTORY.md)_

## 1. Why OpsX exists

Written from the seat of a senior SOC engineer at Beyon Cyber who did this work by hand:

- **Every morning, 1–2 hours:** log into each customer's Splunk one by one. Is data arriving? Licence OK? Disk OK? Errors?
- **Silent failures:** a firewall's logs stop on Tuesday and nobody notices until Friday. For three days the
  detections were blind for that customer, while we believed we were delivering.
- **Customer questions:** "did you receive my firewall logs on the 12th?" costs an hour to answer.
- **Incidents:** "data stopped" means hours checking forwarder, network, Splunk queues, splunkd.log, licence
  and timestamps one by one.
- **Reports:** monthly reports are screenshots and copy-paste.
- **Changes:** approvals are lost in email, with no proof the change did not break anything.

## 2. The promise

> **For every customer and every managed service: are we delivering what we promised, and what evidence
> proves it?**
>
> Every 5 minutes OpsX proves each customer still has the visibility they pay for. When they don't, it says
> why, who is affected, and proves it.

What OpsX is **not**: a SIEM, a ticketing tool, or an auto-fix engine. It is self-hosted and organisation-neutral.

## 3. Rules we never break

1. **Real data only.**
   - **Missing:** a missing value is a gap; it is never 0 and never Healthy.
   - **Not integrated yet:** shown as "not configured", with the next step.
2. **No changes to customer systems (ADR-0009).** Monitoring is strictly read-only. Workflow Studio may run
   diagnostic operations (reads, searches, later approved diagnostic commands) and internal OpsX operations, with
   limits and audit. External changes (restart, reconfigure, deploy, delete) are disabled until ADR-0010 and a
   security review.
3. **Condition and evidence are separate.**
   - **Condition:** Healthy / Degraded / Broken / Unknown.
   - **Evidence:** fresh, stale, failed, not configured.
   - **Freshness:** a result older than 15 min is Unknown.
4. **Explain, don't just colour.** Every result says what happened, what it can harm and what to do next.
5. **Summary first, details on demand.** No noisy pages; noise is folded away, never deleted.
6. **Verified, not assumed.**
   - **Issues:** an issue closes only after 3 healthy checks in a row.
   - **Milestones:** each is checked on a real Splunk before it is pushed.
   - **Pushes:** only on the user's OK.

### Works in every deployment (agreed 2026-11-04)

The same OpsX runs everywhere; only configuration and connections change. These rules apply to **every**
milestone, not only the AWS ones.

| # | Where OpsX runs | What it reads |
|---|---|---|
| A | The user's AWS lab | Splunk on EC2 in the same account |
| B | Beyon's AWS account | Splunk in the same account |
| C | A central Beyon account | Splunks in other accounts and Regions |
| D | Anywhere, including on-premises | Splunk on-premises, no AWS at all |
| E | Mixed | Some customers on AWS, some on-premises, some on shared servers |
| F | A private network without internet | AWS through private endpoints |

1. **AWS is optional.** OpsX works fully for on-premises customers. With no AWS connection, AWS views say
   "Not connected", never Healthy.
2. **Every architecture:** dedicated, shared, multi-account, multi-Region and mixed environments.
3. **Nothing hardcoded:** no AWS account, Region, customer name or resource owner in code.
4. **Ownership is approved by a person.** Discovery may propose it (for example from tags); an authorised
   engineer approves it. Shared resources stay Shared.
5. **Lab and production evidence stay separate:** every connection is marked lab or production.
6. **Read-only, least privilege;** the exact permission list is published for review.
7. **No long-term AWS access keys:** an instance role when OpsX runs on AWS; IAM Roles Anywhere or approved
   federation when it runs on-premises; cross-account access through approved role ARNs and temporary credentials.
8. **Private endpoints, service by service:** each AWS API is checked on its own.
9. **Connection Doctor names the failure precisely:** authentication, connectivity, missing permission,
   service unavailable, unsupported Region.
10. **Optional capabilities stay optional:** AWS Health depends on the account's support plan; without it OpsX
    uses the AWS data it can read.

## 4. Goals

Targets are proposed; G1, G2 and G6 are now measured on the Assurance KPIs page (M4).

| # | Goal | Target | Measured by |
|---|---|---|---|
| G1 | Catch a silent source fast | Within its learned silence threshold + one 5-min check | Issue opened vs last event |
| G2 | Explain it without a human search | Investigation ready ≤ 1 min after the issue opens | Investigation `ranAt` vs `opened_at` |
| G3 | Shorten the morning round | ≤ 5 min for all customers | Home page (the shift brief was removed 2026-11-04) |
| G4 | Answer a customer's evidence question | ≤ 1 min, with an exportable proof | Evidence lookup (I-5) |
| G5 | Monthly report | 0 manual steps | Reports |
| G6 | No false "fixed" | 0 issues closed without 3 healthy checks | Verified recovery |
| G7 | Every live customer fully set up | 100% with a package, a connection and approved checks | Portfolio "next step" |
| G8 | Predict instead of react | Licence, disk, certificate and retention warnings before the limit | Forecasts (R7, proposed) |

## 5. Status

> **This is the one official phase list (2 Dec 2026).** Older files with other numberings are history; the table below says
> where each of their requirements went.

| Phase | Name | State |
|---|---|---|
| 1 | Navigation and base UI | Implemented; final recheck open (R19) |
| 2 | Splunk Control Center | Accepted on the lab (core); live status open (R21) |
| 3 | Search Studio and macros | Implemented; acceptance open (Q10) |
| 4 | Configuration and file explorers | Read-only on the lab, checks open (R24); editing built, switched off |
| 5 | AWS workspace and cloud cost | Implemented; acceptance open |
| 6 | Recovery and export | Design approved, discovery built (P6.2), never run on the lab. Paused while 8 runs |
| 7 | Functionality, usability, investigation exports and redaction | Planned, after 8 |
| **8** | **Universal onboarding and integration** | **In progress.** One connection command for AWS and Linux servers built (ADR-0021); not run on the lab. Other providers not built. Details: `docs/rebuild/PHASE8_ONBOARDING_PLAN.md` |

| Where it was asked | Requirement | Now in |
|---|---|---|
| `rebuild/MASTER_PLAN.md` 0–4 | Journeys, shared domain, first SOC journey, AWS on the case | 1–5; gaps in 7 |
| `rebuild/MASTER_PLAN.md` 5 | Sentinel, Azure, Splunk Cloud | 8, one approval each |
| `rebuild/MASTER_PLAN.md` 6; `opsx-next` phases 4, 5, 7 | App-consistent backup, isolated restore, cross-Linux move, drills with RPO/RTO | 6 |
| `rebuild/MASTER_PLAN.md` 7 | 20+ tenants, 1,000+ alarms, partial permissions | 7; onboarding in 8 |
| `planning/OPSX_INVESTIGATION_UX_REDESIGN_BACKLOG.md` | Triage queue, situation workspace, acceptance criteria | 7 |
| `rebuild/FEATURE_PARITY.md` 2.14 | Case export (printable proof) | 7, with redaction |
| `opsx-next` phase 8 | Windows agent, Azure; penetration and load tests | Connectors in 8; tests in 7 |
| `rebuild/OPEN_ISSUES.md` R26 | A second sign-in factor or single sign-on | 7, before real customers |

The sections below are older backlogs. They still count unless the table says otherwise.

Done work, the idea log and the decision log are in [progress/HISTORY.md](progress/HISTORY.md). Add a row there with each milestone.

### Open: Product redesign (`docs/REDESIGN_PLAN.md`)

- Iteration 2 built (Situation Room, investigation page, Resource 360° canvas + inspector; denial causes; honest global controls). Next: owner review on the real account → improve → Security, Cost, Recovery, Explore, Accounts & Access → rest of OpsX module by module. Ctrl+K resources/actions and Ask OpsX (fixed questions, assistant-ready design) after the review.

### Open: Cloud Operations (`docs/CLOUD_OPERATIONS_PLAN.md`)

- Phase 1 live check: a console change in the lab account (made by the owner) shows in the Activity Log with its actor in ≤ 15 min.
- **Live checks (owner), in order:** create the routine change role (`docs/runbooks/aws-control-center.md`) → tags / stop / start / reboot / snapshot / image on a throwaway `t3.micro`; then modify role → resize, volume change, a security-group rule; then build role + deploy role → restore test, copy to a second Region, deploy a template to a new `opsx-*` stack, and one recorded drill.
- Open after the live checks: Workflow Studio node that requests operations through the same API; scheduled backups (AWS Backup plans); application-level restore tests (attach to a test instance); provider adapters for Azure / GCP once a destination account exists.
- Phase 3 needs a second AWS account owned by the owner (cloning target).

### Open: AWS Operations

- Validate on the real Stockholm account after the owner attaches `deploy/aws/OpsX-EC2-Role-policy.json`.
- Security workspace: identity explorer, finding investigation; Resource 360° for Splunk-02; topology incomplete-vs-discovered view.
- Needs approval: EventBridge → SQS change feed (creates AWS resources); per-resource cost (paid Cost Explorer setting).

### Plan: evidence → correlation → situation → act and prove (agreed 2026-11-01)

| # | Milestone | Contains | Proven by | Status |
|---|---|---|---|---|
| M1 | **Evidence** | Visibility gaps (I-1): volume within normal, data quality (on time, correct timestamps, clean parsing), forwarder connected; data pipeline analysis (I-2) for silent sources and the new checks; lab scenarios for each | Real Splunk + lab scenarios | **Built 2026-11-01** — [note](progress/2026-11-01-m1-evidence.md) |
| M2 | **Situations: correlation and root cause analysis** | Dependency map; observations linked by same path / depends on / time window (30 min) / correlated change; probable root cause with causal chain; affected customers (confirmed / potentially affected); projected impact; ruled-out causes; one Slack message per situation | A multi-alarm scenario becomes one situation with the right probable cause | **Built 2026-11-02** — [note](progress/2026-11-02-m2-situations.md) |
| M2.1 | **Source reporting levels** (found in the lab: a stopped simulator showed every host Healthy because learned limits were hours long) | Three timing layers: the source's own rhythm (typical gap → **Late, needs check**), a level by device sensitivity (Critical 10 min · High 30 min · Standard 2 h · Low 24 h → **Not reporting**), suggested from the log type and never lowered automatically (a source whose normal pauses do not fit asks a person for an exception); engineers change any level directly (reason required, versioned, audited), including **Not watched (testing only)**; silence checked every 1 min for Critical/High; Late on screen only, Slack for Not reporting; host report shows last seen and limit | A stopped feed is Late within minutes and Not reporting by its level's limit; a level change keeps history | **Built 2026-11-03** — [note](progress/2026-11-03-reporting-levels.md) |
| M3 | **Forecasts + shift brief** (I-3, I-4) | Licence limit at the current pace, disk full in N days, certificate expiry, retention shorter than the contract; shift brief per customer on screen and in Slack | Brief generated from real data | **Shift brief removed 2026-11-04** (by decision); forecasts moved to R7 — idea kept in [ideas/M3-forecasts-and-shift-brief.md](ideas/M3-forecasts-and-shift-brief.md) |
| M4 | **Log delivery verification + Assurance KPIs** (I-5, I-6) | "Did we receive X between T1 and T2" with exportable proof; MTTD, MTTI, MTTR, verified recoveries, coverage — the goals above measured | Real numbers, no estimates | **Built 2026-11-03** — [delivery check](progress/2026-11-03-m4-delivery-check.md), [Assurance KPIs](progress/2026-11-03-m4-assurance-kpis.md) |
| M5 | **Packages drive setup and thresholds** (P3) | A package sets the expectations and their thresholds (e.g. allowed delay per tier) | A new customer set up in one flow | **Parked 2026-11-03**, part of R4 — idea kept in [M5-packages-drive-setup.md](ideas/M5-packages-drive-setup.md) |
| M6 | **Decisions** | HTTPS → email approve/reject (P4) → read-only SSM design (after a security review) | Your decisions first | **Parked 2026-11-03** — idea kept in [M6-decisions-https-email-ssm.md](ideas/M6-decisions-https-email-ssm.md) |
| D | **Design polish** (agreed 2026-11-04): information reaches the SOC engineer clearly | 1 shared pieces + guide → 2 issue and situation pages → 3 Telemetry and Home → 4 Customers, Infrastructure, Reports → 5 the rest; push after each step | Page checks at 1440/390 px, both themes; live check on a temporary Splunk | **Done 2026-11-04** — [steps 1–2](progress/2026-11-04-design-polish-1.md), [screen shapes](progress/2026-11-04-screen-shapes.md), [steps 3–5](progress/2026-11-04-design-polish-2.md) |
| — | Polish (F1, F3, F4) | With each milestone | — | Ongoing |
| — | User-type features | Last | — | Later |
| — | **Operate:** `opsxctl upgrade/rollback`, `secrets rotate`, release images | — | — | Later |

Each milestone: discuss → build → verify on a real Splunk with lab scenarios → push on the user's OK → update this file.

### Roadmap from the vision (agreed 2026-11-04)

The 40 ideas of the 2026-11-04 vision proposal are the **long-term product vision**; the milestones below are
the **development roadmap**. Only R1 is agreed as next. The order after it is a proposal, and every milestone is
discussed before it is built. **Nothing before R8 needs AWS.** Existing features are improved, not rebuilt
under new names.

| # | Milestone | Vision ideas | Status |
|---|---|---|---|
| R1 | **Advanced Telemetry Assurance:** a source still reports, but expected security log types are missing, much lower than normal, or only health/system logs arrive | 7, 8 (the parts of the pipeline OpsX can read) | **Built 2026-11-04** (`7f97be7`) — [note](progress/2026-11-04-r1-telemetry-assurance.md) |
| R2 | **Scheduled Search Health:** skipped, failed or delayed Splunk searches — execution only, not detection-rule quality | new | **Built 2026-11-04** (`cdbb7f2`) — **ownership to discuss later** (see *Waiting for a decision*) — [note](progress/2026-11-04-r2-scheduled-searches.md) |
| R3 | **Known problem matching** and better root-cause explanations (other possible causes, ownership-based escalation) | 23, 25, 27 | **Built 2026-11-05** (not pushed yet) — [note](progress/2026-11-05-r3-known-problems.md) |
| R4 | **Service catalog and delivery assurance:** Step A editable Services → Packages → Customer Service Agreements (versioned, two-level approval, effective dates); Step B Expected → Configured → Observed with both gaps, source mapping, coverage, drift; includes parked M5 | 9, 21, 26 | **Step A built 2026-11-05** (not pushed yet) — [note](progress/2026-11-05-r4a-service-catalog.md) · Step B next |
| R5 | **Customer 360° and dependency registry** on the existing customer and topology views | 1, 2, 17 | Proposed |
| R6 | **Customer evidence and change verification:** meeting evidence pack, before/after evidence on changes, reliability scorecards | 19, 20, 34 | Proposed |
| R7 | **Operational quality and forecasting:** KPI definitions, alert quality, monitoring at scale, job heartbeats, OpsX self-health with an outside warning, retention, certificate expiry, capacity forecasts | 6, 11, 24, 29, 30 | Proposed |
| R8 | **AWS read-only integration:** the user's lab first; production connectivity designed around Beyon's approved architecture | 3, 10, 22 | Proposed |
| R9 | **AWS Regions and impact:** SVG Region map with an evidence table, regional health, blast radius across AWS dependencies, cloud configuration drift, regional risk scenarios | 4, 5, 28, 31, 36 | Proposed |
| R10 | **Recovery verification and resilience assurance:** post-failover checks, DR readiness, backup and restore evidence, drills — scope depends on access and ownership | 12, 13, 14, 15 | Proposed |
| Backlog | Shift brief and handover (removed by decision), more SIEM vendors, synthetic telemetry (lab only), cost attribution, customer portal, AI assistant, controlled automation, multi-Region OpsX | 16, 18, 32, 33, 35, 37, 38, 39, 40 | Future |

The 40 vision ideas are listed in [progress/HISTORY.md](progress/HISTORY.md).

### Agreed backlog (from the 29 Oct feedback)

| # | Item | Status |
|---|---|---|
| F1 | Summary first on the remaining pages (Telemetry, Infrastructure, Packages, Playbooks, Reports) | Partly done (Home, Customers, Splunk logs) |
| F2 | Customer picker with an "All customers" summary | **Done** (`c96b2ab`) |
| F3 | Live refresh with "updated … ago" on every page | To do |
| F4 | One meaning per word (Unknown / Not set / Not checked) and short hints | To do |
| F5 | Setup wizard for a new customer | To do |
| P1 | OpsX owns licence ingestion (no central licence server needed) | **Done**; add and edit the contracted limit in the platform (2026-11-01) |
| P2 | Licence and ingestion as its own high-priority view | **Done** (all-customer summary); Home card to do |
| P3 | Packages drive setup: package → expectations created automatically, approve only differences | To do |
| P4 | Change approval in detail: customer → service or device, approver email, Approve / Reject from the email | Waiting for decisions (HTTPS, SMTP) |
| P5 | Summary first, details on demand | Rule in place; see F1 |

### Waiting for a decision

| Decision | Options | Recommendation |
|---|---|---|
| **R2 Scheduled Search Health — who owns it** (raised 2026-11-05): scheduled searches belong to detection engineering; is watching that they run SOC Engineering's job? | Keep R2 in OpsX (execution only) · hand it to detection engineering · keep it off until agreed | Discuss with the user and the detection engineering team before using it in production. The code stays (built and verified, `cdbb7f2`); nothing is watched until a person approves searches |
| Server commands (what Splunk cannot show) | Skip, or AWS SSM read-only with a fixed command list, per-server opt-in, audited | SSM read-only design for approval; run a security review first |
| HTTPS and a reachable address | Keep the SSH tunnel, or HTTPS on a private address | Needed before email approval and teammates |
| Email sending (SMTP) for approvals | Provider and account | Decide with HTTPS |
| "No daily allowance approved" for customers | Prompt only, or block the customer as not set up | Prompt (shipped) |

### Later

- **Features per type of user (last, by decision):** shift handover, response-time targets per package, a lead's team view, a manager's monthly report by email, a notification bell and Teams/email channels, SSO, engineers seeing only their customers.
- **Customer read-only view or report link:** needs a security design.
- **Arabic (right-to-left) interface:** if needed.

### Out of scope

- **Detection-rule health** (whether correlation searches are correct): belongs to the detection department. OpsX checks
  only that scheduled searches run (R2, execution health).
- Fixing customer systems from OpsX; becoming a SIEM or a ticketing tool.

## 6. Lab

- **Splunk 01:** Aster Finance's Splunk.
- **Splunk 02:** a shared central Splunk (now just one more monitored Splunk).
- **Where:** both on AWS; OpsX runs on the AWS server and is reached through an SSH tunnel.
- **Who owns what:** the user owns the BOTSv3 data simulator, the topology and the lab; this project builds OpsX only.

Update on the server: `cd ~/OpsX && git pull && sg docker -c "cli/opsxctl start"`.
