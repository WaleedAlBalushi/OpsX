# OpsX history

Moved out of [ROADMAP.md](../ROADMAP.md) on 2026-11-16 so the roadmap stays short. Newest first in each table.

## Done

| Date | Milestone | Commit |
|---|---|---|
| 2026-11-16 | **Cloud Operations Phase 0 + 1:** plan and ADR-0010 accepted (external changes only through separate change roles, a catalog, policy, approval, read-back and audit); unified **Activity Log** at `/activity`: OpsX actions, CloudTrail write events, confirmed AWS changes, workflow results and change checks in one append-only, hash-chained timeline; filters, related activity, approved-change match ("no approved change" never means unauthorized), visibility gaps, CSV/JSON export, `opsxctl activity-verify`; resource views recorded once per person and hour | this commit |
| 2026-11-16 | **Repo clean-up:** rebuild/v2 merged into main and removed; unused docs deleted (ai-handoff, archive, finished plans); roadmap history moved here; CODE_MAP is the single entry point | this commit |
| 2026-11-12 | **AWS deep-UX round:** committed lab IAM policy (`deploy/aws/`), no false "no trail" finding when the read is denied; responsive AWS header and short tabs; plain-language visibility message; cost read before credits with a used → credits → after waterfall and budgets matched | `847689c` `55caed5` `fc9f61b` |
| 2026-11-11 | **AWS Stage C + D:** ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront and API Gateway collectors; AWS conditions as OpsX issues (status impaired, alarm, high finding, budget reached, account unreadable) with verified recovery; any AWS resource as a change target; Reports › AWS accounts; Splunk-reported memory and disk in Resource 360°. Not yet validated on the Stockholm account. | [note](progress/2026-11-11-aws-stage-c-d.md) |
| 2026-11-12 | **AWS M6:** customer tag rules (admin-approved, used by AWS issues, Resource 360° and the customer page), AWS Organizations account suggestions, AWS Config history on demand, Workflow nodes "AWS resources" and "AWS changes". Stages C and D complete except EventBridge → SQS and per-resource cost, which need approval. Not yet validated on the Stockholm account. |
| 2026-11-11 | **AWS redesign M1–M5** (owner feedback, plan §14): seven workspaces; Resource 360° (one page per resource, every fact labelled AWS / OpsX / inferred / unknown, blast radius, links to OpsX Splunk connections, customers and issues); Overview; CloudWatch alarms and AWS Health reads; cost reconciliation, usage types, cost types, increases explained (fixed the month forecast counting today twice); security changes with resource impact and network access; Regions world map (enabled / monitored / AWS event kept apart); issues ↔ AWS evidence, what's different since, diagram history. Exact missing permissions and no misleading zeros (P1), EC2 and volumes always drawn (P2). Not yet validated on the Stockholm account. |
| 2026-11-10 | **AWS Account Intelligence B2, Security & IAM:** 11 read-only collectors (IAM users / groups / roles / policies, sign-in / MFA / masked access keys, Access Analyzer, Security Hub, GuardDuty, Inspector, CloudTrail trails, Config, KMS, WAF, S3 settings); exposure and hygiene indicators each with AWS evidence and what they don't prove (reachability needs address + route + NACL + security group); effective access never claimed; services not enabled shown as such | [note](progress/2026-11-10-aws-b2-security.md) |
| 2026-11-10 | **AWS Account Intelligence B1, Cost & Budgets:** separate read-only billing connection; Cost Explorer daily / monthly cost, AWS forecast and anomalies under a hard daily request limit (20 by default, pages and doctor probe counted); AWS Budgets, Free Tier, Cost Optimization Hub; OpsX comparisons labelled (month to date vs same days last month, 7-day increases); savings from AWS plus inventory facts with no invented price; freshness shown | [note](progress/2026-11-10-aws-b1-cost.md) |
| 2026-11-10 | **AWS Account Intelligence A3, change detection:** CloudTrail write events every 5 min (cursor, dedup, under 2 req/s) trigger targeted re-reads of the touched services; full reconciliation still catches missed events; events kept 90 days (actor, action, resource, time, outcome, source IP for admins / SOC leads, no user agent); Changes & History page links each configuration change to the API call that made it; diagram badges recent changes | [note](progress/2026-11-10-aws-a3-changes.md) |
| 2026-11-10 | **AWS Account Intelligence A2, automatic architecture diagram:** account → Region → VPC → AZ → subnet (tier from the route table), resources placed where AWS says, configured routes / load balancing / connectivity / security edges with their evidence, inferred pairs as suggestions, measured designed in (not collected); interactive (find, layers, collapse, saved positions, click for evidence), security view, freshness line, official AWS icons | [note](progress/2026-11-10-aws-a2-topology.md) |
| 2026-11-10 | **AWS Account Intelligence A1, discovery and coverage:** 23 read-only collectors (network, compute, storage, databases, Resource Explorer long tail) in a separate `aws-collector` container, typed relationships with their AWS evidence, configuration changes (before / after), coverage per account × Region × service (permission gaps shown as such), all enabled Regions by default, generated least-privilege IAM policy, Resource Explorer page, 10 AWS areas | [note](progress/2026-11-10-aws-a1-discovery.md) |
| 2026-11-09 | **Change Management C7, one process:** evidence inside the request form (search every recorded issue, open or recovered, with a preview of what is frozen: dates, affected resources, check results while open, investigation, notes; past-period preview), **Approval & notifications** section (authorized approver, To / CC who only read, sender, preview of the exact emails, submit and send, delivery log); personal Gmail / Microsoft 365 mailboxes by OAuth (send-only scope) next to the organization sender | [plan §7](CHANGE_MANAGEMENT_PLAN.md) |
| 2026-11-08 | **Change Management C5, email and Slack:** approval email (SMTP or Microsoft 365) with Approve / Request changes / Reject links that open OpsX (sign-in + MFA as that approver, single-use, version-bound, 72 h), Slack summary, one central decision; Change Management plan C1–C6 complete | [note](progress/2026-11-08-change-management-c5-channels.md) |
| 2026-11-08 | **Change Management C6, history:** search across people, resources and notes, date range, CSV export, print, retention (365 days records / 90 days logs, admin-set, open changes never removed) | [note](progress/2026-11-08-change-management-c6-history.md) |
| 2026-11-08 | **Change Management C4, verification:** after the work OpsX checks the chosen conditions (checks healthy for N min, issue recovered, no new problem for H h, Splunk healthy) and sets Verified or Verification failed with the reason; no condition = never verified | [note](progress/2026-11-08-change-management-c4-verification.md) |
| 2026-11-08 | **Change Management C3, evidence:** past issues, past periods (what OpsX recorded then), state now, OpsX report, links and files (PDF, images, text, logs, CSV ≤ 10 MB, content-checked), all frozen with when collected and the condition then; optional | [note](progress/2026-11-08-change-management-c3-evidence.md) |
| 2026-11-08 | **Change Management C1 + C2:** own navigation tab, full lifecycle, several targets from OpsX's inventory, timeline, scoped optional alert muting, old requests migrated | [note](progress/2026-11-08-change-management-c1-c2.md) |
| 2026-11-08 | **Workflow Studio Code node:** sandboxed JavaScript (QuickJS in WebAssembly, in its own worker per run; no Node, network or files; time, memory, stack and size limits; admin switch). Universal-actions plan U1–U7 complete | [note](progress/2026-11-08-workflow-studio-code-node.md) |
| 2026-11-08 | **Workflow Studio U7, governance:** policies per allowed command and package (who may use it, each use approved), approvals that pause a run and resume it from its checkpoints (not by the person who started it, note to reject, expiry, cancel), Wait for approval node, Approvals & activity page | [note](progress/2026-11-08-workflow-studio-u7-governance.md) |
| 2026-11-08 | **Workflow Studio U6, HTTP and integration packages:** HTTP API connections (sign-in, private addresses only when allowed), HTTP request node (GET / HEAD, path only, metadata and loopback never, no redirects), integration packages as JSON (reads only; POST only when declared read-only), approved by someone other than the importer, each operation a node; API integrations page | [note](progress/2026-11-08-workflow-studio-u6-http.md) |
| 2026-11-08 | **Workflow Studio U4, remote commands:** typed commands checked against approved rules (no shell), SSH (pinned host keys) and AWS SSM (OpsX's own document, own role) adapters, per-server access check, Remote command node, off switch and limits, every command audited; Allowed commands page; setup runbook | [note](progress/2026-11-08-workflow-studio-u4-commands.md) |
| 2026-11-08 | **Workflow Studio U3, servers & access:** SSH and AWS SSM execution connections (own credentials, never monitoring ones), servers (by hand or from AWS instances / Splunk hosts), bindings (one server or a rule, admin only), access rules that say why a server can't be reached, `server` targets and "Run commands" filter, Servers & access page | [note](progress/2026-11-08-workflow-studio-u3-access.md) |
| 2026-11-08 | **Workflow Studio U2, data:** computed `{{= }}` expressions in every field (JSONata, time- and depth-limited), Transform node, Parse text node (JSON, lines, key = value, table, patterns with named groups) in a killable worker | [note](progress/2026-11-08-workflow-studio-u2-data.md) |
| 2026-11-08 | **Workflow Studio U1, lists and loops:** Select targets (by type, customer, name, Region, state, tag and what the target can do; targets that can't are listed with the reason), For each (concurrency, continue or stop on a failing item) and Collect (every item's result in one list); each item checkpointed on its own; a run with some failed items is Partly failed; run history and canvas per item | [note](progress/2026-11-08-workflow-studio-u1-loops.md) |
| 2026-10-26 → 28 | Foundation (login, MFA, roles, audit, encrypted secrets), setup (customers, packages, connections, Connection Doctor), Splunk read-only connector, discovery, approved baseline, checks every 5 min, issues with verified recovery, playbooks, change approval, lab scenarios, Slack notifications | — |
| 2026-10-28 | Every OpsX Platform canvas page built on real data; verified on a real Splunk | `5194fb9` |
| 2026-10-29 | Customer navigation: Ctrl+K search, sidebar customers, portfolio cards, previous/next, Home "Needs you now" | `aa772c0` |
| 2026-10-29 | Customer picker on every page with an "All customers" summary; licence for all customers on one screen | `c96b2ab` |
| 2026-10-29 | Splunk logs page (splunkd.log patterns, noise folded, real lines), investigations read Splunk's own log, cause → harm map | `e04a9e1` |
| 2026-10-30 | UI guide (build pages without screenshots) | `9854779` |
| 2026-11-01 | Charts explain themselves: instant hover card on every chart, time windows (issue, server, licence), click a licence day for its hours; "What makes up today's usage" shown every day; "Approve all" visibility checks | [note](progress/2026-11-01-charts-and-approvals.md) |
| 2026-11-05 | **R4 Step A — editable service catalog:** Services with several requirements (each its own verification type), Packages (versioned bundles), Customer Service Agreements (package + add-ons + custom requirements, scope, contract owner, effective dates); drafts submitted for approval — operational by a SOC Lead, contractual by the named contract owner, never by the author; manual confirmation for promises OpsX cannot verify; existing packages and assignments migrated, nothing deleted | [note](progress/2026-11-05-r4a-service-catalog.md) |
| 2026-11-05 | **Lab run fixes** (first run on the AWS lab): one host with its own log types is that host stopping, not a shared path; Splunk health off the data path said as such; "0 KB received" no longer counts as proof; lab "no noise" judged on other hosts only. AWS lab replay can stop one host or log type (`replay_control.py`) | [note](progress/2026-11-05-lab-run-fixes.md) |
| 2026-11-05 | **R3 Known Problem Matching:** a confirmed cause now says whose side (customer · ours · not determined) and what was done; "Seen before" on Situation and Issue pages and in Slack shows past verified situations of the same customer with their confirmed cause (strong: same check or same Splunk problem; possible: same log type on another host), never as proof; KPIs count causes by side and repeats | [note](progress/2026-11-05-r3-known-problems.md) |
| 2026-11-04 | **R2 Scheduled Search Health:** approved scheduled searches checked every 5 min for execution (on time, not skipped, no errors — failures read from Splunk's search messages because the scheduler logs them as success); a disabled, unscheduled or deleted approved search is a Broken alarm; the scheduler of every Splunk checked with the health job; Scheduled searches section on SIEM health with approvals and every readable search not watched, with the reason; new playbook "Scheduled Search Not Running"; situations group skipped searches under their scheduler, never searches with their own cause; 3 lab scenarios | [note](progress/2026-11-04-r2-scheduled-searches.md) |
| 2026-11-04 | **R1 Advanced Telemetry Assurance:** a host can keep reporting while an expected log type has stopped. Discovery learns each host + log type pattern once a day (steady, regular batch, event-driven, learning); only steady and regular ones are proposed, a person approves; each log type is security or health. Degraded = Late or Partial reporting, Broken = every security log type missing even if health logs arrive. Sources shows log types per host; one queue row per host; situations group the same log type lost on several hosts as a probable shared problem without claiming where; the Data Pipeline playbook checks other log types, other hosts, renamed log types and parsing; KPIs count partial security visibility apart from blind time; 4 lab scenarios. All 5 required cases passed on a temporary Splunk | [note](progress/2026-11-04-r1-telemetry-assurance.md) |
| 2026-11-04 | **Design polish finished (steps 3–5):** every page that answers a question opens with a verdict card (state, answer, facts, one action): Home (situations first), Telemetry Sources / Ingestion & licence / SIEM health / Delivery check, Issues queue (each row its verdict), Situations, customer page, Infrastructure and server page, Splunk logs, Coverage, Change Approval, Onboarding, service report; SIEM health uses the data-path rule; fixed sidebar on desktop; no coloured card edges left | [note](progress/2026-11-04-design-polish-2.md) |
| 2026-11-04 | **Every screen shape:** slide-in menu below 1024 px, two-row top bar with scrolling tabs, tables as labelled blocks on a phone (every table, automatically), 40 px touch targets; all 33 pages checked at 390 / 768 / 1024 / 1440 / 1920 px in both themes with no error and nothing off screen | [note](progress/2026-11-04-screen-shapes.md) |
| 2026-11-04 | **Design polish, steps 1–2:** every result read as verdict → numbers → limit bar → evidence (`facts.ts`, `FactStrip`, `LimitBar`, `Checked`); issue and situation pages rebuilt; Visibility gaps rows; splunkd.log and Splunk health findings off the data path folded as "Unrelated", never the cause; grouped alarms show their situation's probable cause; shorter volume and allowance sentences | [note](progress/2026-11-04-design-polish-1.md) |
| 2026-11-03 | Review fixes: delivery check with both times, no automatic level lowering (exceptions), probable vs confirmed cause, KPIs counted once per source (lost vs late), signed proofs | [note](progress/2026-11-03-review-fixes.md) |
| 2026-11-02 | **M2 Situations:** many alarms → one situation with a probable root cause, causal chain, potentially affected sources, measured impact, ruled-out causes, changes at the time; Split / Merge; one Slack message per situation | [note](progress/2026-11-02-m2-situations.md) |
| 2026-11-02 | README rewritten for v2 with diagrams and flows | `e50eef1` |
| 2026-11-01 | Edit a customer's licence limit in the platform (Telemetry → Ingestion & licence): versioned with a required reason and full history; engineers request a change; an open "over allowance" issue follows the new limit and closes only after verified recovery | [note](progress/2026-11-01-licence-limit-edit.md) |

## The 40 vision ideas (2026-11-04)


1. Service, asset & dependency registry
2. Support different customer architectures
3. AWS estate & resource discovery
4. AWS regional disruption monitoring
5. Blast radius analysis
6. OpsX self-health and disaster recovery
7. Deep security visibility monitoring
8. End-to-end log pipeline monitoring
9. Service delivery gap analysis
10. Secure AWS cross-account monitoring
11. Reliable monitoring at scale
12. Post-failover verification
13. Disaster-recovery readiness assurance
14. Backup, replication & restore-test assurance
15. Disaster-recovery drills and evidence
16. Engineering morning shift brief
17. Customer 360°
18. My engineering work & shift handover
19. Before-and-after change verification
20. Customer meeting evidence pack
21. Source inventory drift detection
22. Unified multi-tool evidence
23. Better root-cause explanations
24. More trustworthy assurance KPIs
25. Smart escalation and responsibility
26. Package-driven customer onboarding
27. Known problem library
28. Interactive AWS Region world map
29. Predictive infrastructure and ingestion forecasting
30. Periodic job and heartbeat monitoring
31. Cloud configuration drift assurance
32. Additional SIEM and monitoring platforms
33. Synthetic telemetry verification
34. Service reliability scorecards
35. Cloud cost & capacity attribution
36. Regional risk scenario planning
37. Customer read-only evidence portal
38. Evidence-based AI investigation assistant
39. Controlled engineering automation
40. Multi-Region high-availability deployment of OpsX


## Idea log

New ideas go here first (date, idea, source), then move into a table above when agreed.

| Date | Idea | Source |
|---|---|---|
| 2026-10-29 | Global search across customers, hosts, issues, changes | Built (`aa772c0`) |
| 2026-10-29 | Splunk's own licence warnings (5 warnings in 30 days blocks search) as a check | Proposal → I-4 |
| 2026-10-29 | Learned normal range per source and hour of the week | Proposal → I-1 |
| 2026-10-30 | Senior SOC engineer roadmap (I-1 … I-6) | Proposal, waiting for the go |
| 2026-11-01 | Keep the licence limit in sync with Splunk (licence pool quota): read and compare first, then "Apply to Splunk" through Change Approval with a separate write account | User idea; **parked** — the lab runs a Trial licence where pools cannot be edited; needs an Enterprise or Developer licence |
| 2026-11-04 | Vision proposal with 40 ideas (service assurance, engineering operations, operational resilience) | Kept as the long-term vision; grouped into R1–R10 and a backlog |
| 2026-11-01 | Connect all evidence into one correlated **Situation**: probable root cause, causal chain, affected customers (confirmed / potentially affected), projected impact, ruled-out causes, correlated changes; one Slack message per situation | User idea; integrated plan M1–M6 under discussion |

## Decision log

| Date | Decision |
|---|---|
| 2026-11-11 | AWS redesign direction from the owner (`AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14): seven workspaces, Resource 360°, digital twin, Region map; acceptance test "understand the account without the AWS Console". Priorities 1 and 2 built (exact missing permissions, denied never shown as zero, EC2 and volumes always drawn); 3 to 6 wait for design agreement and the Stockholm re-check. |
| 2026-11-10 | AWS Account Intelligence approved (`AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §13): official AWS Architecture Icons; least-privilege policy generated from the collectors; separate `aws-collector` container; all enabled Regions by default (never enables one); Cost Explorer capped at 20 requests a day (pages counted, configurable); CloudTrail kept 90 days with actor, action, resource, time, outcome and source IP (restricted), no user agent; VPC Flow Logs deferred (architecture ready). Order A1 → A2 → A3 → B1 → B2 → C → D. |
| 2026-11-08 | Workflow Studio universal actions decided: typed commands checked against an admin allow-list plus catalog actions (no shell); SSH and AWS SSM both in U4; a SOC lead or admin (not the author) approves actions, allow-list rules and integration packages; sandboxed Code node after U4. |
| 2026-11-08 | Workflow Studio becomes a general automation platform: generic nodes run operations defined as data (actions, integration packages) through purpose-bound connections, under a policy (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md, U1–U7). Monitoring access is never execution access; no free shell. Owner asked to start; U1 built first. Open: typed commands vs catalog only, SSH or SSM first, approvers, code node. |
| 2026-11-07 | Workflow Studio Phase 1 milestones 1–2 built: engine + separate runner + Studio UI; custom Splunk searches checked by Splunk's parser at every subsearch level. |
| 2026-11-07 | Direction: Operational Control Platform with three classes (diagnostic, internal, external change). ADR-0009 proposed; monitoring core stays read-only; external changes need ADR-0010. |
| 2026-11-07 | Workflow Studio proposed (docs/WORKFLOW_STUDIO_DESIGN.md): own graph engine on Postgres, React Flow editor, separate runner; waiting for approval, ADR-0009 needed before write actions. |
| 2026-11-07 | AWS Stage 4a built (doctor, EC2, EBS, CloudWatch CPU/network) with instance-role credentials; Stockholm validation pending. |
| 2026-11-07 | Steps 4–6 done in one pass: Matrix/History/Volume rework, Splunk environment cards and page, Issues as cards, cross-customer ingestion comparison, topology to Source detail. |
| 2026-11-07 | Step 3: a source = customer + host/index/sourcetype with all its expectations; Source Detail page owns the per-source view. |
| 2026-11-07 | Refinement plan approved (6 steps, push per step). Steps 1–2 done: richer customer cards, customer tabs as summaries with a button to each full view. A source = all expectations of a host/index, not one expectation. |
| 2026-11-07 | Visual direction "Signal Deck" approved from a design canvas and built with the OpsX colours (`web/src/console/deck.tsx`): Overview, Customers, Customer detail and Ingestion first, then the other workspaces. See `progress/2026-11-07-signal-deck.md`. |
| 2026-11-06 | Dedicated workspaces for Topology & Dependencies, Ingestion & Licensing, Splunk Operations and AWS Operations, on one assurance model. AWS stays read-only and needs design approval (`AWS_OPERATIONS_DESIGN.md`) before any connector. Replaces the earlier "no AWS tab" position |
| 2026-11-06 | Frontend rebuilt in React: console shell, Overview matrix, Issues workspace, Investigation page, customer workspace, Telemetry and SIEM tabs, topology modes, reports, Technical Baselines. See `FRONTEND_REBUILD.md`. |
| 2026-11-06 | Platform upgrade built: `mostly_steady` learning for any customer, six monitoring states, stable Splunk health alarms, agreements and packages retired (data kept), KPIs inside Reports, new menu, connected situation actions, topology with log route and recorded stages, reporting gaps report, ingestion and disk estimates, "what changed" on Overview. See `progress/2026-11-06-platform-upgrade.md`. |
| 2026-11-06 | Product direction reset: OpsX stays a SOC Engineering monitoring and assurance platform for each customer's dedicated Splunk. Customer agreements and the standalone KPI page are to be retired, with technical baselines kept and KPIs moved into Reports. R4 Step B is cancelled. Validate the connected Splunk first (`runbooks/validation-single-splunk.md`), then decide the minimum changes from evidence. |
| 2026-11-06 | AWS, collector, VPN, topology growth and the Region map are documented in `FUTURE_ARCHITECTURE.md` and not built now. They extend the same engine as evidence sources, never as separate applications. |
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
| 2026-11-04 | The 40 vision ideas stay the long-term vision; development follows milestones R1–R10, discussed one at a time. Existing features are improved, not rebuilt. |
| 2026-11-04 | Every deployment is supported (scenarios A–F): AWS optional, nothing hardcoded, ownership approved by a person, lab and production separate, read-only least privilege, no long-term AWS keys, private endpoints per service, precise Connection Doctor failures, AWS Health optional. |
| 2026-11-04 | Shift brief and handover removed from the roadmap: not enough value for the shifts, handovers and settings they would ask engineers to manage. Home stays the start screen and is improved when needed. Forecasts stay as a separate feature (R7). |
| 2026-11-04 | Next milestone: Advanced Telemetry Assurance (R1) — a source that still reports but has lost expected security log types. |
| 2026-11-04 | R1 design agreed: host + sourcetype only (event IDs later); the four states stay — Healthy, Degraded (Late or Partial reporting), Broken (every required security log type missing, even if health logs continue), Unknown; a host can be Reporting while its security visibility is Broken. Event-driven log types are never judged by silence (verifying them needs configuration evidence or an approved test event, later). Expectations need a reliable pattern and a person's approval; engineers can add one by hand. Several hosts losing one log type is a probable shared problem, never proof of where. Slack follows the existing rules (Not reporting, one message per situation). Partial visibility counted apart from full blindness. Learning reads 14 days at most once a day. |
| 2026-11-04 | R2 built now as a platform capability; the SOC team is asked about ownership at production time, not before. Scope: execution health only — a search that runs is not proof the detection works. Each new platform must bring equivalent execution evidence. Agreed: only approved searches are watched (discovery proposes enabled, at least daily, ran successfully); Late = 5 min, or half the interval below 10 min; Degraded = 2+ problems recently (1 for hourly), Broken = no success for 2 × interval; disabling, unscheduling or deleting an approved search is an actionable Broken alarm, never a quiet configuration change. |
| 2026-11-05 | R4 agreed: Service & Packages becomes a fully editable service catalog in three layers (Services with several measurable requirements → Packages → Customer Service Agreements with add-ons and custom requirements). Every measurable requirement will show Expected, Configured and Observed separately; nothing undiscovered is assumed absent, nobody's responsibility is guessed; event-driven log types never judged by silence; retention gaps only when the evidence proves them. Approved agreements never change silently: drafts, reasons, versions, effective dates (the previous version stays in force); operational changes approved by a SOC Lead, contractual ones by the agreement's named contract owner (or an Admin). Not-verifiable promises can be manually confirmed (shown as such, never Healthy). Source mapping by authorized engineers never changes the agreed quantity. Built in two steps: A catalog, B delivery assurance. |
| 2026-11-05 | R3 agreed with the SOC-engineering view: our engineers are not responsible for customer endpoints, they are responsible for what reaches us and for our side. A confirmed cause therefore records whose side it was and what was done, so the next engineer knows whether to tell the customer (with evidence) or fix our side. Matches: same customer only; cause from a list plus a note. |
| 2026-11-05 | R2 ownership to be discussed later: the user thinks scheduled searches belong to detection engineering. R2 stays in the code, unused until searches are approved; no further R2 work until it is discussed. |
| 2026-11-04 | Test data is only for checking that a feature works, on a temporary Splunk and a throwaway OpsX that are deleted afterwards. OpsX never runs on generated data; nothing generated is left in the lab or ~/splunk-lab, and product texts never name test hosts. |
| 2026-11-04 | Charts and maps use the existing SVG kit first; ECharts, React Flow or MapLibre only when a real need is shown. |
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
