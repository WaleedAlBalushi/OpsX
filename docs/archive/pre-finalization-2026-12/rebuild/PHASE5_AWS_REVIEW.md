# Phase 5 — AWS workspace rebuild: consolidated review

> **Status 1 Dec (owner: "go ahead", recommendations D1, D2, D4, D5, D7 approved; D3 later; D6 no; D8 open).**
> Built, not yet checked on the lab: **C1** Cost (`9250002`), **C2** Resource 360° one page (`01a3fea`), **C3**
> Security "What to fix" (`87589c9`), **C4** CloudTrail routine calls (`bdfff98`), **C5** Accounts cards and
> needs-action (`08431ec`), **B10** self-protection (OpsX's own security group and volume). See V3_PROGRESS rows
> AWS-C1…C5.
> **Not built yet:** C6 (new AWS Overview, Resources list ⇄ map, retiring replaced legacy views, customer AWS block),
> guided 6-step onboarding, `sg.restrict_source` (D4; a new write path waits for a lab run), B12 (faster map and
> Backup & DR), D8 (a real lab run of an EC2 action, your call). Owner action: IAM `billing:GetCredits` for D1.

Owner brief "OpsX V3 — Phase 5: complete AWS workspace rebuild" (1 Dec 2026). This is the first deliverable: what
exists, what is wrong, the proposed structure, the backend work actually needed, stages, decisions and acceptance
criteria. **Nothing in this document is built yet.** Figures marked *(lab, 1 Dec)* were read from the lab through the
browser on 1 Dec; everything else is from the code on `rebuild/opsx-v3`.

Confidence: HIGH for code facts (read in the repo), HIGH for lab figures (read from the live API), MEDIUM for the
cost-reconciliation cause (§3.2), which needs one comparison against the AWS Billing console.

---

## 1. What is implemented and verified

**Size.** About 40,000 lines of AWS code: 16 web files (7 of them old pages over 1,200 lines each, shown inside the V3
frame through `.legacy` CSS), 30 server files in `server/src/aws/` and `server/src/operations/`.

| Area | Implemented | Verified on the lab |
|---|---|---|
| Account connection (instance role, default chain), Doctor | Yes (`aws/doctor.ts`) | Yes: identity, account match, per-read dry runs *(lab, 1 Dec)* |
| Inventory collectors (EC2, EBS, VPC, SG, ENI, EIP, IAM, KMS, RDS, Lambda, DynamoDB, …) | Yes (`aws/discovery.ts`, `reads.ts`) | Yes: 89 resources, coverage 39 complete · 4 denied · 3 not enabled *(lab, 1 Dec)* |
| Relationships / AWS network map | Yes (`aws/topology.ts`, 1,034 lines) | Browser-checked earlier (A3); slow: 12–25 s |
| Resource 360° | Yes, 10 views (`AwsResource.tsx` + `pages/AwsResource360.tsx`, `AwsResourceWorkspace.tsx`) | Loads again since `ba74b56` (it answered 500 on 30 Nov–1 Dec: connections without a host) |
| Security & IAM indicators, network exposure | Yes (`aws/exposure.ts`, `security-changes.ts`) | 13 indicators (6 high, incl. TCP 22 open to 0.0.0.0/0 on two instances, root without MFA); 0 findings from AWS security services *(lab, 1 Dec)* |
| CloudTrail event history → Activity log | Yes (`aws/cloudtrail.ts`, `activity/ingest.ts`) | Yes, but 98 of the last 100 AWS events in 7 days are `ssm:UpdateInstanceInformation` *(lab, 1 Dec)* |
| Cost: daily, 13-month history, by service/Region/account/usage type/record type, budgets, forecast, anomalies, allocation | Yes (`aws/billing.ts`, `finance.ts`, `cost-analysis.ts`) | Collector runs: 1 request per part, cap 20/day, refresh every 12 h *(lab, 1 Dec)*. Reconciliation against the Billing console (R25) not done |
| Credits remaining / expiry | Code ready (`aws/credits.ts`) | **Unavailable**: needs `@aws-sdk/client-billing` (Q15, waiting for approval) |
| Cost per resource | No (paid opt-in, D4/Q18) | Shown as unavailable, correctly |
| Operations engine: preview, policy, approvals, MFA for critical, read-back, audit | Yes (`server/src/operations/`) | Splunk control and dry runs checked (W1); see §1.1 for AWS actions |
| Self-protection | `ec2.stop`, `ec2.reboot`, `ec2.resize` refused on the instance OpsX runs on (`operations.controller.ts:141`) | Code only |
| Backup & DR, CloudFormation templates | Yes (`AwsRecovery.tsx`, `cloud.controller.ts`, `actions-stack.ts`) | Not on the lab |

### 1.1 AWS operations: honest status

No record in `docs/` of any AWS write operation being **run** against the lab; the server write test (W1) was dry runs
and previews only. So every action below is "implemented, preview checked at most, execution not lab-verified".

| Capability | Catalog action | Status |
|---|---|---|
| EC2 start / stop / reboot | `ec2.start`, `ec2.stop`, `ec2.reboot` | Implemented; previews seen; execution **not lab-verified** |
| Resize instance | `ec2.resize` | Implemented; not lab-verified |
| Tags | `ec2.tags` | Implemented; not lab-verified |
| EBS snapshot / modify / attach / detach | `ebs.snapshot`, `ebs.modify`, `ebs.attach`, `ebs.detach` | Implemented; not lab-verified |
| AMI create / copy to Region / share | `ec2.create_image`, `ami.copy_region`, `ami.share` | Implemented; not lab-verified |
| Security-group rules | `sg.ingress_add`, `sg.ingress_remove` | Implemented; not lab-verified. **No single "restrict this rule's source" action** (needs add + remove) |
| CloudFormation change set / execute | `cfn.change_set`, `cfn.execute` | Implemented; not lab-verified |
| Network changes (routes, NACL, subnets) | — | **Missing** (only through templates) |
| IAM / policy changes | — | **Missing by design** (OpsX never changes IAM) |
| RDS, Lambda, DynamoDB, S3 actions | — | **Missing**; read-only |
| Restore from snapshot / backup | Recovery plans exist | Partial; restore test not run |

---

## 2. What is incomplete or missing

1. **Credits remaining and expiry**: blocked on Q15 (dependency approval). Today OpsX can only show credits *applied*.
2. **Expected payable amount**: cannot be computed honestly without remaining credits; today it shows forecast only.
3. **Savings recommendations**: Cost Optimization Hub / Compute Optimizer are not read (enrollment + read permission).
   OpsX's own idle checks (stopped instance with volumes, unattached volumes, unused EIPs) exist only partly.
4. **CloudTrail noise handling**: no grouping or classification; routine heartbeats bury real changes.
5. **Security response**: indicators have no confidence class, no recommended response, and no link to a preview of a
   safer configuration.
6. **Permission causes**: the Doctor and `ReadGaps` already explain SCP vs IAM where AWS says so
   (`pages/AwsDiscovery.tsx:257`), but the Accounts page shows it inside a long table, not as an action list.
7. **Customer attribution**: per-account mapping (`aws_account_customers`) puts every resource of the account under its
   customer; R18 (an instance attributed to Aster while it serves Cedar) is still open.
8. **Lab verification of AWS write operations** (§1.1).
9. **Onboarding**: no guided flow; set-up is spread over Accounts, Doctor, IAM policy generator and Control Center.

---

## 3. Problems found (UX and technical)

### 3.1 Structure and navigation
- **Two generations of pages.** Seven large old pages (`web/src/pages/Aws*.tsx`) are embedded in V3 frames through
  `.legacy` CSS. Each brings its own tabs, tiles and tables, which is why the AWS area looks inconsistent and crowded.
- **Too many levels.** AWS has 5 section tabs, then sub-views (`?view=`), then Resource 360° has 10 tabs
  (Workspace, Summary, Network, Storage, Security, Monitoring, Cost, Activity, Relations, Manage). The same resource
  facts appear in Workspace and in the evidence tabs.
- **Repeated areas.** "What changed" appears on the Command Center, Security (changes), Resource 360° (Activity) and the
  Activity log, each with its own filter rules.
- **Slow pages.** AWS network map ~21 s, Backup & DR > 25 s *(lab, 30 Nov sweep)*.

### 3.2 Cost figures that don't agree *(lab, 1 Dec)*
- **December shows $0.** The last cost refresh ran on 30 Nov at 22:53 UTC, *before* December began; no December figure
  has been read, but `thisMonth.gross` is `0`. Missing data shown as zero; it must say "not read yet for December, next
  refresh by …".
- **Budget $156.34 vs spend $154.25 for November.** The budget's "actual" ($156.337, AWS Budgets, updated 30 Nov 17:27,
  unblended cost) differs from Cost Explorer's November gross ($154.25, estimated, read 22:53) by $2.08. The credits
  applied in November ($156.34) equal the budget figure, and November net is −$2.08. Likely cause: the two figures
  count different record types or were read at different times (MEDIUM; to confirm against the Billing console, R25).
  The page must show both periods, both definitions, both read times and the difference, not two unexplained numbers.
- **Budget ≠ money.** The budget panel says "remaining −$56.34"; nothing on the page says credits covered November in
  full (net −$2.08). An engineer reads "over budget" as "we owe money".

### 3.3 Counts that don't agree *(lab, 1 Dec)*
- Inventory: **89 resources**, of which **37 are `aws_other`** (seen by AWS, not modelled by OpsX). Category totals
  count the 52 modelled ones. Header and categories count different things and don't say so.

### 3.4 Security
- Indicator titles carry API vocabulary ("configured as reachable from the internet on TCP 22 (security group
  sg-…)"); evidence fields (`iam:GetAccountSummary`, …) sit in the main view.
- "Configured as reachable" is the right wording but there is no explicit class for *potential exposure* vs *verified
  reachability* (OpsX never tests reachability) vs *unknown (not read)*.
- No path from "SSH open to the world" to "preview the safer rule" in one place.

### 3.5 CloudTrail
- 98/100 events are one routine call; no grouping, no "routine" class, no "this was OpsX itself" marker.
- API activity and confirmed configuration changes (`aws_resource_changes`, before/after) are shown separately.

### 3.6 Accounts & Access
- One very long page: connection, Doctor rows (one per Region × read), coverage matrix, IAM policy generator, customer
  mapping, operation policies and forms. The 4 denied reads are among 46 rows.

### 3.7 Technical
- Resource 360° and Security crashed on a connection without a host (fixed `ba74b56`, 1 Dec).
- `/api/aws/security` and `/resource360` rebuild the full OpsX context per request; fine at lab size.
- The legacy pages keep their own data hooks; several fetch `/aws/resources` (all rows) independently.

---

## 4. Proposed AWS workspace structure

**Principle:** one AWS item in the sidebar, four questions, one resource page. Operations stay in the one shared queue
(Changes › Operations) and Backup & DR stays its own item; both are linked, not duplicated.

| View | Question | Replaces |
|---|---|---|
| **Overview** `/aws` | What needs attention, what changed that matters, what it costs, what waits for approval? | Command Center |
| **Resources** `/aws/resources` | What do we have, how is it connected, what is wrong with it? List ⇄ Map toggle | Explore (inventory, map, changes), AWS network map |
| **Security** `/aws/security` | What is exposed or risky, how sure are we, what do we do? | Security & IAM sub-views |
| **Cost** `/aws/cost` | What did we spend, what is left, what will we pay, why did it change, what can we save? | Cost's six views |
| **Accounts** `/aws/accounts` (gear in the AWS header; also in Settings › Integrations & access) | Is each account connected and fully readable, and what needs fixing? | Accounts & Regions, Control Center set-up |

**Resource 360° `/aws/resource/:id`: one page, no tabs.**

```
┌ Identity strip: name · type · ID · account/Region · customer (how attributed) · state · read 3 min ago ┐
├ Status now (health, alarms, open problems) ─────┬ Actions (approved operations, side panel) ──────────┤
├ How it connects (compact relationship map: VPC, subnet, SGs, volumes, IAM role, OpsX services) ──────┤
├ What changed (config changes first; routine API calls folded) ─┬ Risks (security, with confidence) ───┤
├ Cost (what OpsX can attribute; "per-resource cost unavailable" when it can't) ─────────────────────────┤
└ Evidence ▸  (one drawer: every field AWS returned, by source and read time: today's 8 evidence tabs)    ┘
```

**Customer view.** The customer workspace's Environment section gets an **AWS** block: that customer's resources
(attributed by tag rule or a dedicated account), shared ones marked shared, each opening the same Resource 360°.
Unattributed resources are listed as unattributed, never guessed.

**Overview layout.** One band of four answers (attention · changes · cost · approvals), then one "needs you" list
merging security highs, AWS alarms, permission gaps and waiting approvals, worst first.

---

## 5. Design changes recommended

1. **Retire the `.legacy` pages in the AWS area** by rebuilding each view on V3 parts (`app/page.tsx`, `status.tsx`,
   `charts.tsx`). Old components are deleted only after the new view is accepted on the lab.
2. **Progressive detail everywhere.** Plain-language first line; "Evidence" opens the API fields, request names and raw
   JSON. Nothing is removed, only moved one click down.
3. **Shared parts (new, small):** `Figure` (amount + period + estimated/final + read time), `SourceNote` (source,
   observed/calculated/estimated, read time, confidence), `EvidenceDrawer`, `CoverageBar`
   (complete / denied / not enabled / failed), `FindingCard` (what · where · why · confidence · response · action).
4. **Cost overview answers the 8 questions in one screen:** spent this month (or "not read yet"), budget used and left
   *for its own period*, credits applied / remaining / expiry (remaining: "unavailable" until D1), expected payable
   (only when credits are known; otherwise "can't be computed: remaining credits unknown"), spend over 13 months
   (bars, gross vs credits vs net), top services (bars), month-over-month change by service and usage type
   (diverging bars), savings list. Clicking a service opens its usage types and, for EC2, the instances OpsX knows
   with their hours and type (usage evidence, not per-resource cost).
5. **Reconciliation panel** whenever two figures look comparable but aren't: periods, definitions, read times,
   difference.
6. **Security as finding cards** grouped by risk; classes **Confirmed configuration · Potential exposure · Verified
   (OpsX tested) · Unknown (not read)**. SSH 0.0.0.0/0: affected instances, why it matters, "Preview a restricted
   rule" (preview only; running it is an approved operation).
7. **CloudTrail grouped**: routine calls folded into one line per call and resource ("UpdateInstanceInformation ×98,
   SSM agent heartbeat"); OpsX's own reads marked "OpsX"; security-sensitive calls (IAM, SG, KMS, CloudTrail,
   key/route changes) highlighted; config changes with before/after first. Raw events one click away.
8. **Accounts page = one card per account**: connected · identity · Regions · coverage bar · last sync · customers;
   below it **"Needs action"**: each gap with its cause type (missing IAM permission · SCP deny · service not enabled ·
   Region not supported · read failed · set-up incomplete) and who can fix it. Full matrix under "Advanced".
9. **Guided onboarding** (6 steps from the brief) reusing today's endpoints; IAM steps show the generated policy and
   stay owner steps.
10. **Half-screen first:** every new view checked at 1440, 960 and 375 px; base text 14 px, no 11 px metadata rows.

---

## 6. Backend changes actually required

All compute-only on data OpsX already stores unless marked. **No new collector, no extra Cost Explorer requests, no
second operations engine.**

| # | Change | Where | Cost / risk |
|---|---|---|---|
| B1 | Current month "not read yet" instead of 0 when the last refresh predates the month | `aws/finance.ts` | None |
| B2 | Reconciliation fields: budget period and cost type vs Cost Explorer period, record types, read times, difference | `aws/finance.ts` | None |
| B3 | "Why it changed": month-over-month by service and usage type from stored history/usage-type data | `aws/cost-analysis.ts` | None |
| B4 | Idle/waste observations from inventory: stopped instances with attached volumes, unattached volumes, unassociated EIPs, old snapshots; evidence + assumptions, no invented savings | new `aws/waste.ts` | None |
| B5 | CloudTrail classification (routine / OpsX's own / change / security-sensitive) and grouped counts in the Activity API (`?group=1`) | `activity/ingest.ts`, `activity.controller.ts` | None; raw rows unchanged |
| B6 | Finding model: confidence class, plain explanation, recommended response, linked catalog action | `aws/exposure.ts`, `security-changes.ts` | None |
| B7 | Permission gaps grouped by cause type with "who can fix it" | `aws/doctor.ts` | None |
| B8 | Per-resource attribution with its source (tag rule · dedicated account · unattributed · shared); account mapping no longer makes every resource the customer's | `aws/resource360.ts`, inventory queries | **Decision D5** |
| B9 | New catalog action `sg.restrict_source` (replace one rule's CIDR in one change, with read-back) | `operations/actions-modify.ts` | **Decision D4**: a write action |
| B10 | Self-protection extended: OpsX host's security groups and root volume refused for `sg.*` and `ebs.detach` | `operations.controller.ts` | None |
| B11 | Credits remaining via `GetCredits` | `aws/credits.ts` (ready) | **Decision D1** |
| B12 | Faster AWS map and Backup & DR (query and payload review) | `aws/topology.ts`, `operations/cloud.controller.ts` | None |

---

## 7. Implementation stages

| Stage | Content | Ends with |
|---|---|---|
| **A. Audit** | This document | Your decisions on §8 |
| **B. Architecture** | Routes, shared parts (`Figure`, `SourceNote`, `EvidenceDrawer`, `CoverageBar`, `FindingCard`), nav changes | A short design note + nav registry change |
| **C1. Cost** | B1–B4 + new Cost overview, reconciliation panel, service drill-down, savings list | Lab check: figures vs Billing console for Oct and Nov |
| **C2. Resource 360°** | One-page layout, evidence drawer, attribution source (B8) | Lab check on the three instances |
| **C3. Security** | B6 + finding cards, preview of a restricted SSH rule (B9 if approved) | Lab check: SSH finding → preview (not run) |
| **C4. CloudTrail** | B5 + grouped Activity, "what changed before this problem" on the resource page | Lab check: heartbeat folded, real changes visible |
| **C5. Accounts & onboarding** | B7 + account cards, needs-action list, guided set-up | Lab check: the 4 denied reads explained with their cause |
| **C6. Overview & navigation** | New Overview, Resources list ⇄ map, retire replaced legacy views, customer AWS block | Route sweep (all AWS routes, half screen) |
| **D. Verification** | Unit tests for B1–B10; security review of B9/B10; operations safeguards unchanged | Test results recorded |
| **E. Lab acceptance** | §9 with you on the lab; optional: one approved real run of `ec2.reboot` on a non-OpsX lab instance to move §1.1 to "lab-verified" | Your sign-off |

Each stage is its own commits on `rebuild/opsx-v3`; you pull and check after each. Per your way of working: no local
servers; I check on the lab in the browser.

---

## 8. Risks, costs and decisions for you

| # | Decision | Recommendation | Effect |
|---|---|---|---|
| D1 | Add `@aws-sdk/client-billing@3.1156.0` (same version as the other SDK packages) for remaining credits and expiry; needs IAM read `billing:GetCredits` added by you | **Yes** | No AWS charge; without it "credits remaining" and "expected payable" stay unavailable |
| D2 | Cost Explorer budget: keep cap 20/day and 12-h refresh; add one refresh right after a month starts | **Yes** | About +1–2 requests a month (≈ $0.02) |
| D3 | Savings data from Cost Optimization Hub (free; needs enrollment and a read permission you add) | Optional, later | Without it, savings are OpsX's own idle observations (B4) without AWS estimates |
| D4 | New write action `sg.restrict_source` | **Yes**, risk "high", approval always, never on the OpsX host's SGs | Lets an engineer fix SSH 0.0.0.0/0 in one previewed, approved change |
| D5 | Attribution rule: account mapping attributes a resource only when the account is marked **dedicated** to one customer; otherwise tag rules, else "unattributed" | **Yes** | Some resources move from a customer to "unattributed"/"shared" until tag rules cover them (fixes R18) |
| D6 | Per-resource cost opt-in (paid, 14 days) | **No** | Resource cost stays "unavailable"; EC2 usage evidence shown instead |
| D7 | Delete replaced legacy AWS pages after each stage is accepted | **Yes** | Smaller code; old views gone for good |
| D8 | One real lab run of an EC2 action (reboot of a non-OpsX lab instance) to verify the engine end to end | Your call | Moves operations from "implemented" to "lab-verified" |

Not done without you: IAM or SCP changes, enabling AWS services, paid data, write operations on the lab, merging to
`main`.

---

## 9. Acceptance criteria

**Cost**
- The overview answers spend, budget left (with its period), credits applied/remaining (or "unavailable" with the
  reason), and expected payable (or why it can't be computed), with read time and source on each figure.
- A month with no data reads "not read yet", never $0.
- Budget and Cost Explorer figures for November show both periods, definitions and the difference; October and
  November totals match the Billing console within the same definition.
- Selecting EC2 shows its usage types and month-over-month change.

**Resource investigation**
- Opening an EC2 instance shows identity, status, relationships, changes, risks, cost evidence and actions on one page
  with no tabs; every raw field is still reachable in the evidence drawer.
- "What changed before this problem" lists the resource's changes before a problem's start.

**Security**
- SSH 0.0.0.0/0 appears as a finding card with the affected instances, class "Confirmed configuration", impact,
  response and a working preview of the restricted rule (not executed).
- Missing security-service permissions are shown as "not read", separate from findings.

**CloudTrail**
- The 98 heartbeat calls collapse to one line; the two resource changes stay visible; raw events open on demand.

**Accounts & Access**
- One card per account with a coverage bar (39 complete · 4 denied · 3 not enabled *(lab, 1 Dec)*); each denied read
  says whether it is IAM or SCP and who can fix it.

**UX**
- Every AWS route readable at 960 px (half screen) and 375 px: no clipped text, no sideways scroll, ≥ 14 px body text.
- No AWS view repeats another's content; the inventory header says what it counts.

**Operations**
- Existing approval rules, MFA, policies and audit unchanged; self-protection extended (B10); no data lost.

**Visual and usability (added after the owner's review, 1 Dec)**
- One AWS tab row (Overview · Resources · Security · Cost · Accounts); no page shows a second tab row. Views inside
  a page are a switch in its header.
- Every AWS page opens with a visual answer (tiles with a chart, gauge or bar) before any paragraph; definitions,
  API names and calculation notes are closed by default ("How these figures are worked out", "AWS evidence").
- Cost: spend by month is selectable and drives "where it went"; budget, credits and payable each have a visual;
  a value not read is "—" and says why.
- Security: one row per kind of risk listing all affected resources (no duplicate cards); severity, confidence,
  resources and the action are visible without opening the row.
- Accounts: no area is longer than about two screens at 1440 px; forms and the full matrix are opened on demand.
- Every AWS page at 1440 px, 960 px (half screen) and 375 px: no clipped text, no sideways scroll, body text ≥ 14 px,
  tiles wrap (4 → 2 → 1).
- A resource has one investigation page whether opened from AWS, Security, a customer or the map.
