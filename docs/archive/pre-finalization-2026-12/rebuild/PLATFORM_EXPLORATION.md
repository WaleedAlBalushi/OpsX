# Exploration of the running OpsX (`main` `0d33fee`), 23 Nov 2026

Source: the live lab platform (owner's browser session, read-only page visits, no action buttons pressed) and the
code at GitHub `main` `0d33fee`. Lab data only (BOTSv3 hosts, lab customers Aster Finance and Cedar Logistics,
lab AWS account); no real customer data.

## Navigation as built

11 sidebar areas, each with tabs (from `web/src/Shell.tsx` and the `*_TABS` constants):

| Area | Tabs / sub-pages |
|---|---|
| Overview `/` | one page |
| Issues & Investigations | Problems `/issues` · Situations & maintenance · What Changed · Playbooks; detail `/issues/:id` (Why), `/issues/situations/:id` (Understand / Evidence / Investigate / Impact / Recovery) |
| Customers | list; detail tabs Overview · Telemetry · Ingestion · Splunk Operations · AWS · Topology · Evidence · Setup |
| Change Management | New request · Pending approvals · Approved & scheduled · History; detail, edit, decide-by-link |
| Activity | one page (hash-chained log, verify, export) |
| Telemetry | Sources · Matrix · History · Volume & Quality · Delivery Verification · Blind Spots; source detail |
| Ingestion & Licensing | All Customers · Customer Detail · Capacity Warnings |
| Splunk Operations | Environments · Server Performance · Diagnostics · Scheduled Searches · Forwarders |
| AWS Operations | Command Center · Explore (Inventory, Map, Compute health, Storage, Alarms, Changes) · Security · Cost · Recovery · Operations (queue, Templates & migration) · Accounts & Access (Regions map); Resource 360°; investigation |
| Topology & Dependencies | Fleet · Architecture · Relationships · Impact · Flow |
| Workflow Studio | Workflows · Servers & access · Allowed commands · API integrations · Activity |
| Reports & KPIs | Reports (service, hosts, gaps, operations, AWS, change evidence) · KPIs |
| Setup & Administration | Onboarding · Connections · Technical Baselines · Notifications · Integrations · Lab · Admin (Users & roles, Audit, Platform health, Email sign-in) · Account |

## Page notes (live, 23 Nov)

Format: what it gives the engineer · where the data comes from · problems seen.

### Overview `/`
- Gives: one status line ("Broken, 4 problems need you"), queue of problems with age, KPI tiles (telemetry
  visibility, Splunk health, ingestion today, open problems + verified recoveries), allowance chart, customer card,
  recent activity, Splunk server table.
- Data: `GET /api/console/overview`, `/api/portfolio`, `/api/control-tower`.
- Problems: scope stuck to one customer while the page title says nothing about the scope; "59 verified recoveries
  · 7 days" here vs "204 in 7 days" on the customer page (different scopes, not labelled).

### Issues › Problems `/issues`
- Gives: 4 active problems, filters (state, condition, area, owner), per problem: probable cause, age, alarms,
  "may be affected" count, recovery check progress.
- Problems: the cause sentence repeats the title; "Probable cause, not confirmed" on every row (no signal);
  "AWS budget · My Monthly Cost Budget" is shown under **AWS Operations** with the text "a health warning reported
  by the Splunk server" (wrong explanation for a budget alarm).

### Issues › Situations `/issues/situations`
- Gives: one row per probable root cause, start maintenance, acknowledged/broken counters.
- Problems: "4 alarms" in total while Problems shows one problem with 45 alarms (counts disagree); "Fewer things to
  chase 0" reads as a failure.

### Issues › What changed `/issues/changed`
- Gives: monitoring, Splunk and OpsX events in the last 24 h with the "same time ≠ caused" warning. 1 event today.

### Playbooks `/playbooks`
- Gives: 6 read-only playbooks with run counts (Source Not Reporting 9,071 runs), a step library, dry run.
  "Restart a service" shown as a later phase. Good: honest about read-only.

### Customers `/customers`
- Gives: 2 customers (Cedar Logistics, Aster Finance), cards/table, sort, per-customer checks, telemetry, Splunk
  health, servers, open problems, ingestion today vs allowance, 30-day sparkline.
- Problems: Aster "Splunk health Failing" here, "Degraded" on Overview for the same moment.

### Customer detail `/customers/:id` (Overview tab)
- Gives: KPI row, data path (Sources → Splunk → Searches → Ingestion), 30-day health strip, Splunk servers, needs
  attention, recent activity, "how this customer is checked" (7 stages, 103 approved expectations).
- Problems: the raw Splunk health message (a 400-character filesystem list) is printed inline; checks "96/97" here vs
  "100 of 102" on the list.

### Situation detail `/issues/situations/:id`
- Gives: five views (Understand / Evidence / Investigate / Impact / Recovery 0 of 12), what happened, what supports
  it, suspected cause, what remains unknown, next checks, acknowledge / assign / merge / note.
- Problems: the same raw 400-character health message again; "Same problem as…" offers unrelated situations
  (allowance, volume) for a Splunk IOWait problem; 12 recovery checks needed here vs 3 elsewhere, not explained.

### Problem detail (Why) `/issues/:id`
- Gives: the best page in the product. Number in one line ("Over the allowance by 10.6 MiB"), probable cause with
  the measured comparison (+173 % vs yesterday), what OpsX checked (playbook, re-run), expected vs observed chart,
  impact, timeline (last event → detected → investigated → verified), suggested next checks, cause-and-impact with
  each Splunk query named.
- Keep this structure as the model for every case.

### Telemetry
- Sources: 43 sources, one card per host/index/sourcetype, group by condition/customer/index/type, CSV export.
  Counts mix sources (43) and checks (95) on one screen.
- Matrix: 13 hosts × 22 log types for Aster; blank = not expected (explained). Strong.
- History: 69 sources checked, 1-hour squares, hatched = no check result. Strong; 69 here vs 43 on Sources.
- Volume & quality: per-index hourly volume against a learned normal; "Not measured" badge while the text says
  "within its normal range in all 25 measured hours" (contradiction).
- Delivery check: pick host/log type/index/source and a window up to 31 days, signed proof. Strong.
- Blind spots: 2 items: `opsx_aster` "never observed" (while the index reports), Splunk licence capacity denied
  (`opsx_reader` lacks `license_read`), each with the fix. Strong idea; first item is a check-definition bug.

### Ingestion & Licensing
- All customers: today vs allowance, estimate to midnight with confidence and method, 30-day bars (16 days over),
  top contributors, licence capacity "0 of 1 read". Strong.
- Customer detail: empty until a customer is picked (no prompt to pick one).
- Capacity warnings: allowance, licence, disk forecast, each with "needs N hours/points of history".

### Splunk Operations
- Environments: one card per Splunk, application vs server health, CPU / memory / disk, scheduler.
  Scope hides Cedar's Splunk-02 with no hint that a filter is on.
- Server performance: host, CPU, memory, load, disk, measured time, "Why?" link, request a change.
- Diagnostics: splunkd.log patterns with 4 h…30 d windows (empty at first paint).
- Scheduled searches: 4 approved searches, on time / skipped / late / errors; says execution ≠ detection works.
- Forwarders: 0, "empty means none reported, not none exist". Honest; the data source is missing.
- The same Splunk state reads "Degraded" (Overview), "Failing" (Customers), "Broken" (customer page, servers).

### AWS Operations (account 251783195338, eu-north-1)
- Command Center: "39 of 46 checks visible", most urgent first: SSH 22 open on 3 instances with a path diagram
  (internet → IGW → subnets → SGs → instances), what OpsX can't confirm, next actions with Preview, then cost
  (budget 110 %), backups (2 volumes no snapshot, 1 never restore-tested), visibility (4 checks denied),
  hygiene. The strongest page in the product.
- Explore: 78 resources, Inventory / Map / Compute health / Storage / Alarms / Changes, filters, "incomplete
  picture" banner naming the 4 denied reads and 3 services not enabled.
- Security: per-service coverage (IAM, Access Analyzer, Security Hub, GuardDuty, Inspector, CloudTrail, Config, KMS,
  S3), 7 high exposure items, identities (0 users, 6 roles, root MFA off), audit logging (no trail).
- Cost: $110.12 used, credits −$110.12, budget 110 %, daily chart, reconcile view, Cost Explorer requests 7 of 20
  today. Reads stored points (`aws_cost_points`); opening the page doesn't call Cost Explorer.
- Recovery: Protection / Restore tests / Recovery plans; volumes without backup 2 of 3, recovery verified 0.
- Operations: queue (empty now) and Templates & migration.
- Accounts & Access: Regions map (Natural Earth outline), per-Region enabled / monitored / Health, account card.
- Resource 360° (opsx-splunk-01): relationship diagram, inspector, CloudWatch CPU and network, memory/disk from
  Splunk, changes and operations (operation #1 ec2.reboot 7 d ago), cost note, Operate list with risk.
  Problem: **Stop** and **Reboot** sit in the page header of a production Splunk server, next to the title.

### Topology & Dependencies
- Fleet: OpsX → customers → Splunk → indexes, status markers, add shared component, save layout.
- Impact: start from an open problem or any resource; "a suspected dependency is never shown as the root cause".
- Flow: which sources' logs are stored where (logical view from Splunk data).
- Architecture / Relationships: recorded paths (not opened live).

### Workflow Studio
- Workflows: node palette (triggers, targets, logic, output, OpsX, Splunk, AWS, servers, integrations); changes to
  customer systems switched off (ADR-0009). Problem: 5 empty "Untitled workflow" drafts clutter the list.
- Servers & access, Allowed commands, API integrations, Activity: all empty (0 servers, 0 rules, 0 packages),
  each with a clear empty state that says what to do first.

### Change Management
- Pending approvals (0), Approved & scheduled, History (CHG-001 Verified, requested by one person and decided by
  another), new request form, evidence, decide by link, CSV export, 365-day retention.

### Reports & KPIs
- 8 report types (host not reporting, ingestion, operational health, coverage, AWS accounts, investigation
  evidence, monthly service report, daily internal).
- KPIs: MTTD 28 min (28 % within target), MTTA 9 min (82 never acknowledged), MTTR 4 h (80 verified recoveries),
  visibility 88.3 %, 6-month trend, blind time per source (fyodor-l 2.7 d). Formulas page.

### Activity
- One timeline: OpsX actions, CloudTrail write events (1 of 1 Region, every 5 min, copied 9 min ago, kept 365 d),
  AWS configuration changes, workflows, change checks; filters by kind, result, approval coverage ("AWS calls with
  no approved change"), person; CSV/JSON export; verify chain.

### Setup & Administration
- Onboarding: 2 customers (1 live, 1 shadow), 5 connections, 2 of 5 healthy; per-customer onboarding steps
  (profile → servers → access → doctor → discovery 53 waiting → shadow → go live).
- Connections (5): AWS change routine (`aws_change`, secret stored), AWS lab (read-only, instance role), Lab
  billing (`aws_billing`), Splunk 01 – Aster (pinned TLS, token), Splunk-02 – Cedar. **No Slack, email, SSH or
  SSM connection exists** (answers Q4).
- Notifications: no Slack channel yet, email planned; routing table and approval safety rules.
- Integrations: Splunk Enterprise connected (2 instances), Slack not connected, Email planned, AWS CloudWatch …
- Technical baselines: 100 fresh, 1 degraded, 1 can't evaluate, 6 discovered searches undecided; Cedar has
  53 proposed checks to review.
- Lab: scenarios (source stops, feed stops, over allowance, lost access, low volume, wrong time…) all show
  **Failed**, last run 19–25 days ago. Needs a look before trusting them as regression tests.
- Users & roles: 2 users (Admin, Viewer…), invite with temporary password + MFA at first sign-in, role table.
- Platform health: version 2.0.0-dev, worker heartbeat, DB 605 MB, PostgreSQL 17.11, 50 migrations, worker cycle
  every 30 s; slowest cycle per 10 min about 2–3 s over the last 24 h (target under 60 s; the "69 s" on the page is
  the chart's axis), 152 expectations per cycle, watchdog 15 min → Unknown.
- Audit log: append-only sign-in and connection events.

## Cross-cutting findings

1. **One state, three words.** Degraded / Failing / Broken for the same Splunk at the same minute. Needs one status
   vocabulary computed once on the server.
2. **Counts disagree between pages**: checks 96/97 vs 100/102, sources 43 vs 69, recoveries 59 vs 204 vs 80,
   alarms 4 vs 45. Usually different scopes or units (source vs check, 7 days vs month) that the page doesn't name.
3. **Silent scope.** The customer selector filters Splunk, Overview and Environments without saying so.
4. **Raw vendor text in the main view.** Splunk's health message (hundreds of characters) is shown in 4 places.
5. **Mislabelled cause.** The AWS budget alarm is explained as a Splunk health warning.
6. **Dangerous actions at the top.** Stop/Reboot in the Resource 360° header.
7. **Clutter from leftovers.** 5 empty draft workflows; lab scenarios all failed and not rerun.
8. **Strong patterns to keep everywhere:** the Why page structure, AWS Command Center ordering with "what OpsX
   can't confirm", "a dash means no reading, not zero", incomplete-picture banners naming the missing permission,
   matrix and history hatching for "no check result".
9. **Load is fine today:** worker cycles take about 1–3 s for 152 expectations on 2 Splunk instances.
10. **Lab scenarios:** the API judges 14 of 15 runs "missed" (only the 5 Nov one-source-silent run was detected, in
   22 min); several were started and never finished. The regression lab needs a rerun before it proves anything.

## Missing from `FEATURE_PARITY.md` (added as rows)

8 rows added (108 → 116): 2.15 situation actions (acknowledge, assign, split, merge, confirm cause), 3.18 customer
onboarding (shadow → go live), 3.19 baseline governance (exceptions, ignore, history), 4.26 topology editing and saved
layouts, 5.18 change notifications (recipients, preview, email/Slack, message log), 7.7 service and daily reports,
8.12 admin mail apps, 8.13 first-run setup and MFA enrolment. Checked and already covered: lab scenarios (8.10),
servers & allowed commands (5.14), API packages (5.15), workflow approvals (5.13), delivery public key (7.6),
Regions map (4.11), AWS compare/correlation (2.7), clone plans and portability (6.4), drills (6.3), platform health (8.9).
