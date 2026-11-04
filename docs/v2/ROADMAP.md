# OpsX · Vision, goals and status

The living plan for OpsX v2. **Update it with every milestone, new idea or decision** (same commit as the
work). Build phases and the definition of done stay in [PLAN.md](PLAN.md); how pages are built is in
[UI_GUIDE.md](UI_GUIDE.md); milestone details are in [progress/](progress/).

_Last updated: 2026-11-04 (design polish finished)_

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
2. **Read-only.** OpsX never changes a customer system. Anything that would (server commands, restarts) needs
   a security design and the user's approval first.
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

## 4. Goals

Targets are proposed; G1, G2 and G6 are now measured on the Assurance KPIs page (M4).

| # | Goal | Target | Measured by |
|---|---|---|---|
| G1 | Catch a silent source fast | Within its learned silence threshold + one 5-min check | Issue opened vs last event |
| G2 | Explain it without a human search | Investigation ready ≤ 1 min after the issue opens | Investigation `ranAt` vs `opened_at` |
| G3 | Shorten the morning round | ≤ 5 min for all customers | Morning brief (I-3) |
| G4 | Answer a customer's evidence question | ≤ 1 min, with an exportable proof | Evidence lookup (I-5) |
| G5 | Monthly report | 0 manual steps | Reports |
| G6 | No false "fixed" | 0 issues closed without 3 healthy checks | Verified recovery |
| G7 | Every live customer fully set up | 100% with a package, a connection and approved checks | Portfolio "next step" |
| G8 | Predict instead of react | Licence, disk, certificate and retention warnings before the limit | Predictions (I-4) |

## 5. Status

### Done

| Date | Milestone | Commit |
|---|---|---|
| 2026-10-26 → 28 | Foundation (login, MFA, roles, audit, encrypted secrets), setup (customers, packages, connections, Connection Doctor), Splunk read-only connector, discovery, approved baseline, checks every 5 min, issues with verified recovery, playbooks, change approval, lab scenarios, Slack notifications | — |
| 2026-10-28 | Every OpsX Platform canvas page built on real data; verified on a real Splunk | `5194fb9` |
| 2026-10-29 | Customer navigation: Ctrl+K search, sidebar customers, portfolio cards, previous/next, Home "Needs you now" | `aa772c0` |
| 2026-10-29 | Customer picker on every page with an "All customers" summary; licence for all customers on one screen | `c96b2ab` |
| 2026-10-29 | Splunk logs page (splunkd.log patterns, noise folded, real lines), investigations read Splunk's own log, cause → harm map | `e04a9e1` |
| 2026-10-30 | UI guide (build pages without screenshots) | `9854779` |
| 2026-11-01 | Charts explain themselves: instant hover card on every chart, time windows (issue, server, licence), click a licence day for its hours; "What makes up today's usage" shown every day; "Approve all" visibility checks | [note](progress/2026-11-01-charts-and-approvals.md) |
| 2026-11-04 | **Design polish finished (steps 3–5):** every page that answers a question opens with a verdict card (state, answer, facts, one action): Home (situations first), Telemetry Sources / Ingestion & licence / SIEM health / Delivery check, Issues queue (each row its verdict), Situations, customer page, Infrastructure and server page, Splunk logs, Coverage, Change Approval, Onboarding, service report; SIEM health uses the data-path rule; fixed sidebar on desktop; no coloured card edges left | [note](progress/2026-11-04-design-polish-2.md) |
| 2026-11-04 | **Every screen shape:** slide-in menu below 1024 px, two-row top bar with scrolling tabs, tables as labelled blocks on a phone (every table, automatically), 40 px touch targets; all 33 pages checked at 390 / 768 / 1024 / 1440 / 1920 px in both themes with no error and nothing off screen | [note](progress/2026-11-04-screen-shapes.md) |
| 2026-11-04 | **Design polish, steps 1–2:** every result read as verdict → numbers → limit bar → evidence (`facts.ts`, `FactStrip`, `LimitBar`, `Checked`); issue and situation pages rebuilt; Visibility gaps rows; splunkd.log and Splunk health findings off the data path folded as "Unrelated", never the cause; grouped alarms show their situation's probable cause; shorter volume and allowance sentences | [note](progress/2026-11-04-design-polish-1.md) |
| 2026-11-03 | Review fixes: delivery check with both times, no automatic level lowering (exceptions), probable vs confirmed cause, KPIs counted once per source (lost vs late), signed proofs | [note](progress/2026-11-03-review-fixes.md) |
| 2026-11-02 | **M2 Situations:** many alarms → one situation with a probable root cause, causal chain, potentially affected sources, measured impact, ruled-out causes, changes at the time; Split / Merge; one Slack message per situation | [note](progress/2026-11-02-m2-situations.md) |
| 2026-11-02 | README rewritten for v2 with diagrams and flows | `e50eef1` |
| 2026-11-01 | Edit a customer's licence limit in the platform (Telemetry → Ingestion & licence): versioned with a required reason and full history; engineers request a change; an open "over allowance" issue follows the new limit and closes only after verified recovery | [note](progress/2026-11-01-licence-limit-edit.md) |

### Plan: evidence → correlation → situation → act and prove (agreed 2026-11-01)

| # | Milestone | Contains | Proven by | Status |
|---|---|---|---|---|
| M1 | **Evidence** | Visibility gaps (I-1): volume within normal, data quality (on time, correct timestamps, clean parsing), forwarder connected; data pipeline analysis (I-2) for silent sources and the new checks; lab scenarios for each | Real Splunk + lab scenarios | **Built 2026-11-01** — [note](progress/2026-11-01-m1-evidence.md) |
| M2 | **Situations: correlation and root cause analysis** | Dependency map; observations linked by same path / depends on / time window (30 min) / correlated change; probable root cause with causal chain; affected customers (confirmed / potentially affected); projected impact; ruled-out causes; one Slack message per situation | A multi-alarm scenario becomes one situation with the right probable cause | **Built 2026-11-02** — [note](progress/2026-11-02-m2-situations.md) |
| M2.1 | **Source reporting levels** (found in the lab: a stopped simulator showed every host Healthy because learned limits were hours long) | Three timing layers: the source's own rhythm (typical gap → **Late, needs check**), a level by device sensitivity (Critical 10 min · High 30 min · Standard 2 h · Low 24 h → **Not reporting**), suggested from the log type and never lowered automatically (a source whose normal pauses do not fit asks a person for an exception); engineers change any level directly (reason required, versioned, audited), including **Not watched (testing only)**; silence checked every 1 min for Critical/High; Late on screen only, Slack for Not reporting; host report shows last seen and limit | A stopped feed is Late within minutes and Not reporting by its level's limit; a level change keeps history | **Built 2026-11-03** — [note](progress/2026-11-03-reporting-levels.md) |
| M3 | **Forecasts + shift brief** (I-3, I-4) | Licence limit at the current pace, disk full in N days, certificate expiry, retention shorter than the contract; shift brief per customer on screen and in Slack | Brief generated from real data | **Parked 2026-11-03** — idea kept in [ideas/M3-forecasts-and-shift-brief.md](ideas/M3-forecasts-and-shift-brief.md) |
| M4 | **Log delivery verification + Assurance KPIs** (I-5, I-6) | "Did we receive X between T1 and T2" with exportable proof; MTTD, MTTI, MTTR, verified recoveries, coverage — the goals above measured | Real numbers, no estimates | **Built 2026-11-03** — [delivery check](progress/2026-11-03-m4-delivery-check.md), [Assurance KPIs](progress/2026-11-03-m4-assurance-kpis.md) |
| M5 | **Packages drive setup and thresholds** (P3) | A package sets the expectations and their thresholds (e.g. allowed delay per tier) | A new customer set up in one flow | **Parked 2026-11-03** — idea kept in [M5-packages-drive-setup.md](ideas/M5-packages-drive-setup.md) |
| M6 | **Decisions** | HTTPS → email approve/reject (P4) → read-only SSM design (after a security review) | Your decisions first | **Parked 2026-11-03** — idea kept in [M6-decisions-https-email-ssm.md](ideas/M6-decisions-https-email-ssm.md) |
| D | **Design polish** (agreed 2026-11-04): information reaches the SOC engineer clearly | 1 shared pieces + guide → 2 issue and situation pages → 3 Telemetry and Home → 4 Customers, Infrastructure, Reports → 5 the rest; push after each step | Page checks at 1440/390 px, both themes; live check on a temporary Splunk | **Done 2026-11-04** — [steps 1–2](progress/2026-11-04-design-polish-1.md), [screen shapes](progress/2026-11-04-screen-shapes.md), [steps 3–5](progress/2026-11-04-design-polish-2.md) |
| — | Polish (F1, F3, F4) | With each milestone | — | Ongoing |
| — | User-type features | Last | — | Later |

Each milestone: discuss → build → verify on a real Splunk with lab scenarios → push on the user's OK → update this file.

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
| Server commands (what Splunk cannot show) | Skip, or AWS SSM read-only with a fixed command list, per-server opt-in, audited | SSM read-only design for approval; run a security review first |
| HTTPS and a reachable address | Keep the SSH tunnel, or HTTPS on a private address | Needed before email approval and teammates |
| Email sending (SMTP) for approvals | Provider and account | Decide with HTTPS |
| "No daily allowance approved" for customers | Prompt only, or block the customer as not set up | Prompt (shipped) |

### Later

- **Features per type of user (last, by decision):** shift handover, response-time targets per package, a lead's team view, a manager's monthly report by email, a notification bell and Teams/email channels, SSO, engineers seeing only their customers.
- **Customer read-only view or report link:** needs a security design.
- **Arabic (right-to-left) interface:** if needed.

### Out of scope

- **Detection-rule health** (skipped or failing correlation searches): belongs to the detection department; maybe later as its own project.
- Fixing customer systems from OpsX; becoming a SIEM or a ticketing tool.

## 6. Idea log

New ideas go here first (date, idea, source), then move into a table above when agreed.

| Date | Idea | Source |
|---|---|---|
| 2026-10-29 | Global search across customers, hosts, issues, changes | Built (`aa772c0`) |
| 2026-10-29 | Splunk's own licence warnings (5 warnings in 30 days blocks search) as a check | Proposal → I-4 |
| 2026-10-29 | Learned normal range per source and hour of the week | Proposal → I-1 |
| 2026-10-30 | Senior SOC engineer roadmap (I-1 … I-6) | Proposal, waiting for the go |
| 2026-11-01 | Keep the licence limit in sync with Splunk (licence pool quota): read and compare first, then "Apply to Splunk" through Change Approval with a separate write account | User idea; **parked** — the lab runs a Trial licence where pools cannot be edited; needs an Enterprise or Developer licence |
| 2026-11-01 | Connect all evidence into one correlated **Situation**: probable root cause, causal chain, affected customers (confirmed / potentially affected), projected impact, ruled-out causes, correlated changes; one Slack message per situation | User idea; integrated plan M1–M6 under discussion |

## 7. Decision log

| Date | Decision |
|---|---|
| 2026-10-28 | The OpsX Platform canvas is the spec; build its ideas natively, not copy-paste. |
| 2026-10-28 | No fake data; not-integrated parts are shown as ready for integration. |
| 2026-10-29 | No central licence server: OpsX measures licence from each customer's Splunk. |
| 2026-10-29 | Customer picker must offer "All customers" as a summary. |
| 2026-10-29 | Detection-rule health is out of scope (detection department). |
| 2026-10-29 | User-type features come last. |
| 2026-10-29 | Server commands not built without a security design and approval. |
| 2026-10-30 | No screenshots during UI work; follow UI_GUIDE.md and check pages from code. |
| 2026-10-30 | gstack installed in safe mode; its skills are used only at the moments listed in `~/.claude/CLAUDE.md`. |
| 2026-11-03 | gstack removed (it used too many tokens). Milestones: short design review, one smoke test at the end, live check on a temporary Splunk with short limits (skipped for docs/page-only changes), short code review before push. |
| 2026-11-01 | Discuss and agree each roadmap item before building it. |
| 2026-11-01 | Professional names in the platform (Situation, probable root cause, causal chain, affected customers, projected impact, ruled-out causes, forecasts, shift brief, log delivery verification, Assurance KPIs); avoid "Incident" (means a security incident in a SOC). |
| 2026-11-01 | BOTSv3 replay sends events with today's time, so wrong-timestamp checks apply to it normally. |
| 2026-11-01 | Changing an expected value never closes an open issue: the issue moves to the new version and needs 3 healthy checks. |
| 2026-11-03 | M4 agreed: delivery check on Telemetry (source picked from a list, window up to 31 days, any engineer, audited, read-only), proof as a printable page + CSV with a SHA-256 fingerprint, honest "older than retention"; KPIs MTTD, MTTA, MTTR, blind time, visibility, verified recoveries from OpsX's own records, monthly snapshots; targets MTTD ≤ level limit + one check, MTTA 15 min Critical / 1 h others. Built in two parts. |
| 2026-11-04 | Design polish agreed: verdict title ≤ 8 words, numbers in a fact strip (each once per page), comparisons as a limit bar, evidence only when it can explain the problem (the rest folded with the reason), one primary button; no coloured card edges; Beyon navy and teal stay. Pages read the check's stored numbers, not its sentence. Design skills added (impeccable, taste-skill app-screen rules, Emil Kowalski's polish skills) without their binaries or hooks. Screenshots allowed for this milestone only. |
| 2026-11-04 | All screen shapes are supported: phone, tablet, laptop, desktop, wide. Below 1024 px the sidebar is a slide-in menu; on a phone every table row becomes a labelled block; touch targets are at least 40 px. |
| 2026-11-04 | A Splunk health problem off the data path (e.g. red IOWait) is never a silent source's probable cause, in playbooks as in situations; an alarm in a situation shows the situation's probable cause. |
| 2026-11-03 | Review fixes accepted and built: delivery check with event and indexing time; device levels never lowered automatically (exceptions need a person and a reason); situations show probable cause, evidence and what is still unknown; blind time counted once per source and split into lost and late; delivery proofs signed (Ed25519, key outside the database). |
| 2026-11-03 | A normal pause must repeat: only a silence seen at least 3 times in 24 h counts as a source's rhythm; one or two long silences are outages and never ask for a level exception (found when a stopped simulator put 24 sources in "Exception needed"). Levels lowered automatically before the review fix are proposed once more. |
| 2026-11-03 | Level exceptions can be decided several at once: select, one reason, Keep or Approve; each source is still versioned and audited on its own. |
| 2026-11-03 | M5 (packages drive setup) and M6 (HTTPS, email approval, SSM) parked as future plans; ideas kept in `ideas/`. |
| 2026-11-03 | M3 (forecasts + shift brief) parked as a future plan; the discussed design is kept in `ideas/M3-forecasts-and-shift-brief.md`. |
| 2026-11-02 | Source reporting levels agreed: levels 10 min / 30 min / 2 h / 24 h, suggested from the log type, any engineer may change a level (reason required); Late on screen only, Slack for Not reporting; night/weekend quiet hours later. |
| 2026-11-02 | A Splunk server problem explains silent sources only when it is on the data path (forwarding, inputs, indexing, queues, disk, ingestion) or Red; a yellow IOWait does not (found in the live check). |
| 2026-11-02 | M2 idea agreed: many alarms become one situation with one probable root cause. Built as a real platform service on real customers and connections only — no test customer or temporary shared Splunk to demonstrate it. "Potentially affected" customers appear when a real shared path exists. Proven with the existing lab scenarios on the real lab Splunk. |

## 8. Lab

- **Splunk 01:** Aster Finance's Splunk.
- **Splunk 02:** a shared central Splunk (now just one more monitored Splunk).
- **Where:** both on AWS; OpsX runs on the AWS server and is reached through an SSH tunnel.
- **Who owns what:** the user owns the BOTSv3 data simulator, the topology and the lab; this project builds OpsX only.

Update on the server: `cd ~/OpsX && git pull && sg docker -c "cli/opsxctl start"`.
