# Phase 7 — final product pass (platform + approved canvas), 10 Dec 2026

Checkpoint before this work: tag `pre-phase7-final-20261210` (= `ebca58b`, Dev 1's Phase 6 final commit).
Branch: `rebuild/opsx-v3`. `main` untouched. Dev 1's uncommitted Recovery files were not touched (see §5).

## 1. What was compared

| Source | Strength kept | Weakness removed |
|---|---|---|
| Real platform (V3, ~50 rebuilt pages + embedded older views) | Real APIs and data, every workflow with approvals and audit, the diagrams (fleet map, architecture, telemetry flow, impact, dependencies, AWS network, customer map), customer isolation, Recovery (Dev 1) | Tinted gradient bands on headers, uppercase tracked labels, looping "beat" dots, greyed-out header controls on pages that don't use them, old comparison pages offered in search |
| Approved canvas (Phase 7 prototype) | Deeper night-shift navy with three surface steps and quiet hairlines; platform tiles on Home; customer overview that answers "promised, delivered, problems, protected, cost" | Simulated data, prototype-only flows (its workflow designs were rejected by the owner and are not brought over) |

## 2. What changed

| Area | Change | Files |
|---|---|---|
| Identity (every page, old and new) | Tokens moved to the canvas direction: page `rgb(15 21 36)` < panel `rgb(20 27 45)` < row `rgb(28 37 60)`, hairlines 8 % / 15 % (light theme 10 % / 24 % so field edges stay visible), muted text re-checked for 4.5:1. Old pages share the same tokens, so they follow without being edited. | `web/src/styles.css` |
| Page header | No tinted radial band; the state is a sentence-case word with its shape above a quiet title. | `web/src/app/page.tsx` |
| Labels | Uppercase tracked labels replaced by sentence case in 16 files (sizes raised from 9–10.5 px to 10–11.5 px). | `web/src/app/**`, `components/ui/{command,dropdown-menu}.tsx` |
| Motion | The infinitely pulsing freshness dots removed (header, Home); state is a solid dot or a dashed ring. Functional motion kept (bars growing, the recovering spinner, flow on a healthy path). | `AppShell.tsx`, `Home.tsx` |
| Header controls | The customer picker and the time window show only where they change the page (`headerControls()` in `nav.ts`, tested). Pages may still declare their own (`usePageControls`, AWS does). | `web/src/app/nav.ts`, `AppShell.tsx`, `header-controls.test.ts` |
| Home | New platform row (from the canvas): Splunk healthy/answering, Backups saved/discovered (engineers and up; a viewer is told why), AWS spend this month against its budget. Each has loading, empty, error, not-connected and permission states and opens its workspace. Brief panel without a colour wash. | `web/src/app/pages/Home.tsx` |
| Customer overview | Two new figures (Backups, AWS cost this month by OpsX's attribution rules) and a new row: **Open problems and their causes** (the shared open-problem definition, worst first, cause marked Hypothesis or Confirmed) and **Servers and backups** (each server of the customer with what is saved on it, the first failing item named, opening the server in the customer's workspace). A person limited to some customers never loads the account-wide finance view. | `web/src/app/pages/Customers.tsx`, `page.tsx` (KPI strip for 6–7 figures) |
| Search | The `/classic` comparison pages are no longer offered; their addresses still work. | `web/src/app/nav.ts` |

No API, database, permission, approval or audit change. No new dependency.

### 2b. Part 2 — older parts inside new pages rebuilt (V3)

Each old part kept its API, its words for what is and isn't proven, and its write rules; only the drawing changed. The
old components stay for the `/classic` pages.

| Where | Old part (class `legacy`) → new | New file |
|---|---|---|
| Alarm page | Expected vs observed (old bar charts) → V3 bars with labelled limit lines and time-window switch; Seen before; Cause and impact map (found → where → carries → who is harmed, arrows between columns) | `web/src/app/investigation-parts.tsx` |
| Situation page | Events chart → V3 line chart with a "Stopped" marker; Aligned evidence lanes (heat cells, start line, legend, events folded); Known problems; Cause map; Impact diagram → the Topology Impact section (`compact`); Before and after (three cards with healthy-share bars); Confirmed-cause form (side chosen on cards) | `investigation-parts.tsx`, `app/pages/Topology.tsx` (`ImpactSection` exported) |
| Fleet map (all six views) | Selected-resource panel and the add/edit component form → V3 panel: state and evidence words, facts, checks, open alarms, relationships with direction arrows, audited edits | `web/src/app/topology-panel.tsx` |
| AWS › Cost | Where the money goes (services as folding rows with share bars, usage-type tables, Region/account/charge-type bar lists); Increases and their evidence (three evidence columns per service); Reconcile the figures (figure cards + explained differences); read-only billing policy | `web/src/app/aws/cost-parts.tsx` |
| AWS › resource page | What changed (timeline of OpsX diffs and CloudTrail calls, AWS Config history on request); How it connects (depends on → this resource → potential blast radius, every AWS link folded with its call and field); fold-out sections get an open/close arrow | `web/src/app/aws/resource-parts.tsx` |
| Reports | Monthly service report, Host not reporting (gaps) and Operational health → V3 report documents; the gap report adds a timeline of when each source stopped (open gaps red, unreadable periods grey) | `web/src/app/report-docs.tsx` |
| Old labels everywhere | Last uppercase tracked labels (topology cards, workflow node category, AWS matrix, report kickers, playbook conclusion) → sentence case | `console/console.css`, `pages/aws.css`, `pages/Reports.tsx`, `pages/Playbooks.tsx` |

Charts gained two options used above: limit lines on `BandBars`, a time marker on `LineChart` (`web/src/app/charts.tsx`).

Kept as the existing, reviewed components on purpose (they write, ask for credentials or approvals, and a redraw
without a browser check is not worth the risk): AWS operations and templates, the resource Manage panel and next
steps, billing connection forms, Connections' new-connection form, policy controls in Automation, mail settings,
the workflow studio. They follow the new tokens and sentence case. Remaining read-only embeds (Daily, Ingestion, AWS,
Host and Evidence report documents; AWS security/monitoring/network/storage detail; customer telemetry tabs) are next.

### 2c. Part 4 — a new visual world for the whole platform ("Delivery lines", owner's choice, 11 Dec)

| What | Change | Files |
|---|---|---|
| Surfaces | Navy replaced by neutral graphite (dark) and grey-white (light); the rail is the one committed surface, deep ink in both themes | `styles.css`, `app/app.css` |
| Brand teal | Kept; darker shade (#00838A) on light so teal text reaches 4.5:1 | `styles.css` |
| Type | Kanit + Titillium replaced by Geist, with Geist Mono for figures and identifiers | `index.html`, `styles.css` |
| Signature | The delivery line: each customer's path drawn as a line with stations; teal = observed working, purple dashes = suspected break, grey dashes = not observable | `app/delivery-line.tsx`, Home, Telemetry, customer Data path |
| Building blocks | Panels 14 px radius, rows 10 px; problem rows carry one tag (the work state) instead of three; customer cards lose their inner boxes; buttons press to 0.97 with named transitions; nothing slides on hover | `app/ds.tsx`, `app/page.tsx`, `components/ui/button.tsx`, sweep over 11 V3 files |
| Customer evidence report | The new gap report instead of the old one | `app/pages/Customers.tsx` |

The old sections follow automatically: they read the same tokens and fonts. Design rules updated in
`docs/design/DESIGN_LANGUAGE.md` (§3, §4, new §6a).

## 3. Customer questions → where the overview answers them

| Question (owner) | Answer on `/customers/:id` |
|---|---|
| What did we promise? | Expectations table (approved checks), Setup tab |
| What is delivered? | Telemetry checks figure, Last 30 days strip, Expectations with evidence |
| Which infrastructure and applications are theirs? | Servers and backups (new), Splunk servers, Environment tab (servers, Splunk, AWS resources) |
| How is their environment connected? | Data path, Map tab (architecture, telemetry flow, impact) |
| Are their services healthy? | Header state, figures, Needs attention |
| What problems exist and what caused them? | Open problems and their causes (new), Problems tab |
| What changed recently? | Recent activity, Changes tab |
| Ingestion, resource usage, attributable cost | Ingestion by midnight, Ingestion today, Splunk servers CPU/memory/disk, AWS cost this month (new) |
| Backup and recovery status | Backups figure and Servers and backups (new) |
| What needs action? | Needs attention, Open problems, each row links to its investigation |

## 4. Coverage matrix (every section and view in `nav.ts`)

Legend: **Kept** = present and working before this pass, restyled by the token and header changes; **Improved** = changed in this pass;
build = `npm run build` (tsc + vite); unit = `npm test`; browser = loaded on real lab data in the part 3 sweep (§6b):
no error block, no sideways overflow, no capital labels at 1440; key pages also at 960 and 768.

| Section › item › views | Status | build | unit | browser |
|---|---|---|---|---|
| Home › Shift board (brief, needs you now, customers, data path, ingestion, signal pulse, AWS) | Improved | ✅ | ✅ | ✅ |
| Home › Previous Home (`/home/previous`, hidden) | Kept | ✅ | – | ✅ |
| Customers › list (cards, table, filters, add customer) | Kept | ✅ | ✅ | ✅ |
| Customer › Overview | Improved | ✅ | – | ✅ |
| Customer › Environment, Telemetry (8 views), Problems (2), Changes (5), Map (3), Evidence (2), Setup | Kept | ✅ | ✅ | ✅ |
| Customers › Servers, Server workspace (Overview, Splunk, Files, Logs, Activity) | Kept | ✅ | – | ✅ |
| Customers › Splunk (Environments, Performance, Diagnostics, Scheduled searches, Forwarders) | Kept | ✅ | – | ✅ |
| Customers › Telemetry (Sources, Matrix, History, Volume & quality, Blind spots, Delivery check) | Kept | ✅ | ✅ | ✅ |
| Customers › Ingestion & licence (All, Customer detail, Capacity) | Kept | ✅ | ✅ | ✅ |
| Customers › Baselines | Kept | ✅ | – | ✅ |
| Problems › Queue, Situations & maintenance, AWS problems | Kept | ✅ | ✅ | ✅ |
| Problems › Alarm and situation pages (all five views) | Improved (part 2) | ✅ | – | ✅ alarm, Evidence, Impact |
| Infrastructure › Configuration (Explorer, Effective, Changes, Access) | Kept | ✅ | ✅ | ✅ |
| Infrastructure › Server files (Explorer, Access) | Kept | ✅ | – | ✅ |
| Infrastructure › Cloud (Overview, Resources, Security, Accounts) | Kept | ✅ | ✅ | ✅ |
| Infrastructure › Cloud › Cost (Details, Data) and resource pages | Improved (part 2) | ✅ | – | ✅ Details, resource |
| Infrastructure › Fleet map (Fleet, Architecture, Telemetry flow, Impact, Dependencies, AWS network) | Improved (part 2: resource panel) | ✅ | ✅ | ✅ Dependencies |
| Infrastructure › Recovery & Portability (Dev 1) | Kept, untouched | ✅ | ✅ | ✅ |
| Search › Search studio (Search, Library, Macros, Runs, Access) | Kept | ✅ | – | ✅ |
| Changes › Change requests (waiting, scheduled, history, form, detail, decide) | Kept | ✅ | – | ✅ |
| Changes › Operations, Timeline, Activity log | Kept | ✅ | – | ✅ |
| Automation › Workflows, Runs & approvals, Playbooks, Access (servers, commands, API integrations) | Kept | ✅ | – | ✅ |
| Reports › Service, Host not reporting, Operational health | Improved (part 2) | ✅ | – | ✅ service, gaps |
| Reports › other documents, KPIs | Kept | ✅ | – | ✅ |
| Settings › Add connection, Connections (4 views), Integrations & access, Users & roles, Email sign-in, Audit log, Platform health, Lab & scenarios, My account | Kept | ✅ | – | ✅ |
| Shell › sidebar, search (Ctrl K), header controls, user menu, theme | Improved | ✅ | ✅ | ✅ |

Nothing was removed. `/classic/*` pages remain reachable by address.

## 5. Coordination with Dev 1 (Recovery)

Dev 1's working tree (`~/OpsX-Next`) has uncommitted Phase 6 close-out changes (Export to S3 removed, migration
`202612311000_recovery_phase6_close.sql`, `Recovery.tsx`, `RecoveryExport.tsx`, `RecoveryWorkspace.tsx`, `CODE_MAP.md`,
`V3_PROGRESS.md`, runbook, server recovery files). None of those files is changed here. Recovery picks up the new
tokens automatically. The new Home tile and customer figures only **read** `GET /api/recovery/workspace`; they never
show exports. When Dev 1 commits, a rebase onto this commit has no overlapping file.

## 6. Tests

- `web`: `npm run build` (tsc + vite) passes; `npm test` 14 files, 90 tests pass (4 new for header controls).
  Part 2: build passes again, the same 90 web and 867 server tests pass. The new parts are drawing code over the same
  API responses; they get their check in the browser pass.
- Browser pass of the part 2 pages on real lab data (10 Dec), through the read-only test proxy
  (`web/scripts/readonly-proxy.ps1`: GET only, every write refused): alarm page (checks, expected vs observed with live
  Splunk volume, cause and impact), situation Evidence (events chart with the Stopped marker, aligned evidence lanes)
  and Impact (cause map with an empty column, impact diagram), Dependencies with the new resource panel, AWS cost
  Details (increases, where the money goes), AWS resource page (what changed, how it connects), reports (service, gaps).
  Widths 1440, 1280 and 768; dark and light. Fixed during the pass: misleading description while the live volume
  loads; "AWS estimate" repeated on every row; gap-report source names cut off, figures wrapping and the date axis
  running together at 768; thousands separators; capitals in the diagram boxes. Not covered: viewer role, 960 px,
  printing.
- `server`: unchanged; `npm run build` passes and `npm test` 80 files, 867 tests pass (regression check).
- `docs/CODE_MAP.md` is not updated in this commit on purpose: Dev 1 has uncommitted edits to it. The two new files
  (`web/src/app/header-controls.test.ts`, this document) are to be added to it after Dev 1 commits.
- Browser on real data: not possible during part 1 (the tunnel was down); done for part 2 (below) and for the whole
  product in part 3 (§6b).

## 6b. Part 3 — browser pass of the whole product (10 Dec, real lab data)

How: the current build served through a read-only proxy in front of the owner's tunnel (GET only; a POST was tried and
refused with 405, so nothing on the server could change). Signed in as the owner (admin). Pages switched inside the app;
for each page a script waited until no request was pending, then recorded the page title, error blocks, sideways
overflow, uppercase labels and embedded old components.

| Check | Pages | Result |
|---|---|---|
| Every route in the navigation (`nav.ts`), 1440 px | 77 routes: Home, Customers (list, a customer's 8 tabs), Servers, Splunk (5), Telemetry (6), Ingestion (3), Baselines, Problems (queue, situations, AWS problems), Configuration (4), Server files (2), Cloud (5), Fleet map (6), Recovery, Search studio (5), Changes (3 + new), Operations, What changed, Activity, Automation (6), Reports, KPIs, Settings (11), previous Home | All load; no error block; no sideways overflow; no uppercase labels |
| Narrow widths, 960 and 768 px | 22 key pages (Home, customer overview/environment/telemetry, problem and alarm pages, Splunk, Telemetry, Ingestion, Cloud overview/cost/resource, Dependencies, Recovery, Search, Changes, Workflows, gap report, Connections, Audit log) | No sideways overflow, no error block |
| Light theme | Alarm page, reports | Readable; hairlines and cards distinct |
| Visual review (screenshots) | Home, customer overview, alarm, situation (Evidence, Impact), Dependencies, Architecture, Cloud overview and cost, resource page, Recovery, Workflows, Search studio, Connections, reports | See the list of fixes below |

Fixed in part 3: Home's "Needs you now" said "nothing open" while problems were still being read (now "reading…", or
"couldn't read problems" on an error). Fixed in the part 2 pass (same session): see §6.

Seen, not changed (outside this work or not a display fault):
- The lab answers slowly through the tunnel (`/api/auth/me` about 4.6 s, the customer profile 3.6 s); a live Splunk
  volume read on an alarm takes about 20 s. Pages show their loading states meanwhile.
- Recovery still shows **Export to S3**: Dev 1's uncommitted Phase 6 close removes it; not touched here.
- Settings › Connections says "6 connections need fixing" and Add connection "1 connection needs attention": they count
  different sets (all connections and Doctor results vs connections made with the command). Worth one shared wording.
- Automation › Servers: "0 of 2 servers can be reached" for commands; Search studio: no Splunk allows the admin role
  yet (set in Search › Access). Both are lab configuration.
- AWS cost: the biggest usage types show $0.00 while EC2 rose $33.50 (AWS's stored usage-type read); the
  "Where the money goes" month holds only part of the month's usage types.
- Some counts have no thousands separator on older views (e.g. "1726 reporting interruptions").

Not covered: the viewer, engineer and SOC lead roles (only an admin session was available; creating test users needs
your OK), printing, phone widths, and any write (approvals, edits, backups) since the proxy refuses writes by design.

## 7. Remaining limitations

- Browser pass done as admin on real lab data (§6b); other roles, printing and writes not exercised.
- Attributable AWS cost uses OpsX's allocation rules for the current month; cost per resource stays unavailable by
  design (Cost Explorer opt-in, PHASE5_DESIGN §9).
- Backups on the customer overview cover servers with the recovery agent; servers without it are listed in Recovery.
- Part 2 rebuilt the investigation, topology panel, AWS cost, AWS resource and three report documents (§2b). The
  components listed at the end of §2b still embed older layouts; they follow the new tokens and sentence case.

## 8. Deployment

On the server, in the repository on `rebuild/opsx-v3`: `git pull`, then `cli/opsxctl start` (it rebuilds the images
and keeps the running stack up until they are ready). Only the web image changes; no migration, no new environment
variable.
