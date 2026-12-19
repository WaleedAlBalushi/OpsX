# OpsX UX redesign plan

Status: **proposed, waiting for the owner's decisions** (section 7). Written 25 Nov 2026 after a walk through all 53
pages on the server (`http://localhost:15180` through the owner's tunnel, read only). Nothing in this plan is built yet.

Owner's request (25 Nov): the platform is noisy, tabs repeat, there is no planned map (many tabs do the same job in
many places), the diagrams are weak and don't feel current, and the design is too simple. Use the platform as a user
would, check every page in the browser, look at references on the internet, and make a plan.

---

## 1. Where the project stands (read this first in a new session)

- Repo: `\\wsl.localhost\ubuntu\home\stone\OpsX-Next` (GitHub `WaleedAlBalushi/OpsX`), branch **`rebuild/opsx-v3`**.
  Never touch `main`. The owner tests on the AWS server: `cd ~/OpsX && git pull && cli/opsxctl start`.
- V3 progress and every rebuilt page: `docs/rebuild/V3_PROGRESS.md`. Latest shift notes: `docs/rebuild/SHIFT_HANDOFF.md`.
  Open risks: `docs/rebuild/OPEN_ISSUES.md` (R14 = the temporary sign-in switch `OPSX_DEV_AUTO_LOGIN`, to remove later).
- Every page opens in the V3 shell. Old pages stay under `/classic/...` until milestone 10 (owner's OK needed).
- Still old content inside a V3 frame: change detail/form/decide (5b-2), AWS inventory/map/changes (4c-2),
  Resource 360° workspace (4d-2), AWS cost/accounts/recovery/operations (4e-2, milestone 7), workflow canvas (6c-2).
  Plan: rebuild these once, on the new template, in phase P3 below.
- V3 code: `web/src/app/` (shell `AppShell.tsx`, menu `nav.ts`, building blocks `page.tsx`, `charts.tsx`,
  `status.tsx`, `motion.ts`, styles `app.css`), pages in `web/src/app/pages/`. Old pages in `web/src/pages/`.
  Routes in `web/src/main.tsx`.
- Checks: `web/scripts/clean-build.sh` + `npm test` in `web`; server `npm run build && npm test` in `server`.
  Browser checks without risk: `web/scripts/readonly-proxy.ps1` (serves `web/dist`, passes GET only to
  `127.0.0.1:15180`). A second copy with `-Port 5191 -Api http://127.0.0.1:9` shows the signed-out screens.
- Owner's working rules: short answers, ask before assuming, no fake data in the product, never reset Splunk data,
  Docker volumes, BOTSv3 or lab queues, ask before deleting, new dependencies need the owner's OK.

---

## 2. What I found (measured on the server, 25 Nov)

### 2.1 The numbers disagree (worst problem)

Same moment, same lab:

| Where | What it says |
|---|---|
| Header customer picker | Aster Finance · 1 open; Cedar Logistics · 3 or 4 open |
| Command Center (Aster selected) | "13 problems need you" (2 Splunk + 11 AWS) |
| Open alarms `/issues` | "2 active problems" |
| AWS command center `/aws` | "5 situations need attention" |
| Cedar's customer card `/customers` | 3 open alarms, telemetry **Broken** |
| Telemetry `/telemetry` (Cedar selected) | "All 43 sources reporting" (Healthy); Customer 360° says 42 of 44 checks |

Part of this is real scope (AWS conditions belong to the shared account, not to Aster), but no screen names the scope
of a number. Fix first: a calm layout with contradicting numbers is still unusable.

### 2.2 The same job sits in two to five places

- **Problems:** Command Center queue, Open alarms, Situations, AWS command center, AWS Security › Investigations.
- **Changes / events:** What changed, Activity log, Change history, AWS Explore › Changes, AWS Security › Security changes.
- **Maps:** Topology (5 views), AWS Explore › Map, Accounts › Regions map, Customer 360° › Topology, Customer 360° data path.
- **Customer 360° has 8 tabs** (Overview, Telemetry, Ingestion, Splunk, AWS, Topology, Evidence, Setup); 7 copy whole workspaces.
- **Delivery check** in Investigations and Telemetry. **AWS operations** in Operations and AWS. **Recovery** is its own
  workspace and an AWS tab. **Baselines** in Customers & Services, Connections and Customer 360° › Setup.
- The header already filters by customer and time, yet Topology, Ingestion detail and Reports have their own customer picker.
- In 6 workspaces (Command Center, Investigations, Automation, Operations, Reports, Administration) the page tab row
  repeats the sidebar menu exactly.
- Totals: 9 workspaces, **33 menu entries, about 65 page tabs**, up to 3 tab rows deep (AWS: sections → views → sub-views,
  plus filter rows).

### 2.3 Noise: every page opens with the same heavy block

- Pattern on every page: eyebrow, big title, long explanation sentence, tab row, then 4–7 figure cards. Often ~400 px
  before content; content starts below the fold on Telemetry, the AWS map and Customer 360° at 1440×900.
- Figure cards show even when all are 0 (Change requests, Scheduled changes, Runs & approvals open with four zeros).
- AWS map: 3 tab rows + 2 filter rows above it; the diagram starts more than halfway down.
- Long pages: Audit log 22,961 px (4,825 words), Telemetry 6,669 px (1,522 words), What changed 5,976 px, Activity log 5,714 px.
- Every block has the same border, radius and weight: no hierarchy. The owner's references (Torq, SquaredUp, Sumo Logic,
  Metabase SOC dashboards) use one big status, then tiles of different sizes, big numbers and sparklines.

Page measurements (crawl of all routes; cards = card panels, words = visible words, height in px):

| Page | Title | Cards | Words | Height |
|---|---|---|---|---|
| `/` | 13 problems need you | 14 | 770 | 2,622 |
| `/issues/changed` | 95 changes in the last 24 hours | 2 | 1,136 | 5,976 |
| `/telemetry` | All 43 sources reporting | – | 1,522 | 6,669 |
| `/activity` | Activity log | 9 | 1,121 | 5,714 |
| `/admin/audit` | Audit log | 1 | 4,825 | 22,961 |
| `/aws` | 5 situations need attention | 8 | 543 | 1,986 |
| `/aws/explore` | Explore | – | 830 | 2,775 |
| `/aws/accounts` | Accounts & Regions | – | 564 | 2,524 |

### 2.4 Diagrams look like a whiteboard

- Small identical boxes in a mostly empty canvas (the fleet map uses ~30% of its area; it starts at the bottom of the screen).
- Lines cross (Aster's and Cedar's Splunk swap index rows); no layers, so the data path is hard to follow.
- Health is only an icon on a box; lines don't show flowing / late / stopped.
- No time: no "as of", no way to see the map an hour ago.
- AWS network map draws every subnet and instance at once, unreadable at default zoom, no folding of a VPC.
- Five diagram styles, each with its own toolbar (search, type filter, problems only, add component, save layout, zoom).

---

## 3. Rules taken from references

1. **One home per job.** Each answer lives in one place; everything else links to it (Datadog service page, Grafana service overview).
2. **Status first, detail on request** (progressive disclosure: Cisco XDR; Splunk on human-centered SOC design).
3. **Few choices per level:** three to six entries per level (Microsoft navigation guidance). Max one tab row per page.
4. **One scope for the whole screen:** customer and time are global controls in the header (Grafana keeps time and
   environment global). No page asks for the customer again.
5. **Maps in layers:** fixed lanes, health on lines and boxes, drill from a red line to its evidence (Dynatrace
   Smartscape layers; Giant Swarm service graphs flag bad edges).
6. **One object, one page:** the customer page shows everything about one customer with links, not copies (SAP Fiori object page).

---

## 4. The new map (proposed)

From 9 workspaces / 33 entries / ~65 tabs / 3 levels → **10 sections / 24 entries / one tab row max**. Nothing is
deleted: every page moves to one home and every old URL redirects there.

| Section | Entries (what moves in) |
|---|---|
| **Home** | One shift board: problems, waiting for me, changed in the last hour (merges Shift overview + What changed) |
| **Problems** | Queue (alarms grouped into situations; filter by Splunk / AWS / security; absorbs AWS command center situations and AWS Security › Investigations) · Maintenance |
| **Customers** | List → customer page = promise vs evidence per service, links into the sections below (replaces the 8 Customer 360° tabs) |
| **Telemetry** | Sources (matrix and blind spots as views) · History · Ingestion & licence (overview + detail + capacity in one) · Baselines |
| **Platforms** | Splunk (servers, searches, forwarders, logs) · AWS (overview, resources, security, cost, backup & recovery) |
| **Map** | One diagram with layers: fleet, data flow, architecture, AWS network; impact as an overlay |
| **Changes** | Requests (waiting / scheduled / done as filters) · AWS operations · Timeline (What changed, Activity log, change history, AWS changes, security changes in one stream with a source filter) |
| **Automation** | Workflows (runs and approvals inside) · Playbooks · Access (servers, allowed commands, APIs as tabs) |
| **Reports** | Reports · KPIs |
| **Settings** | Connections (incl. notifications, integrations) · Users · Audit · Platform · Lab. My account → user menu |

Also: Delivery check becomes a button on a source. Backup & Recovery workspace folds into Platforms › AWS › Backup.
Page-level customer pickers go; the header's customer and time drive every page.

---

## 5. Key screens (sketches)

**Home (shift board)**
- Top bar: customer chips (All / Aster / Cedar), time range, "checked 1 min ago".
- Hero row: customer problems · problems on the shared AWS account · waiting for your decision. One definition, scope always named; the same figures feed menu badges and every page.
- Left 2/3: problems queue, worst first, source chip (AWS / Splunk), "open the full queue".
- Right 1/3: changed in the last hour, link to Timeline.
- Bottom: one tile per customer with a 7-day trend sparkline (checks passing, problems, ingestion vs allowance).
- No explanatory sentences; each figure has a "?" with its definition.

**Customer page**
- Header: name, status chip, stage (live / onboarding), Splunk environment, owner.
- One row per service: Telemetry, Ingestion, Splunk, AWS, Backup → meter (promise vs evidence), value, "Open in <section> →" (opens that section filtered to this customer).
- Below: open problems, recent changes, evidence report link.

**Map**
- Mode pills: Data flow · Fleet · Architecture · AWS network; "Problems only"; "as of 14:05 · replay 24 h".
- Fixed lanes left → right: Sources → Splunk → Indexes → OpsX checks (AWS network: Region → VPC → Subnet → Resource, foldable).
- Automatic layout, no crossing lines; line colour/dash = health of that hop (dashed red = late or stopped).
- Click a box → side panel with its evidence; the map stays in place. Fit to content; small toolbar.

(The visual version with drawn sketches was published as a private claude.ai page in the owner's first account; this
document has everything it had.)

---

## 6. Phases (each: show the owner first → approve → build → browser check → push → owner tests on the server)

**P0 · Numbers you can trust (first)**
- One definition of "open problem", served by one API, used by menu badges, header picker and every page.
- Every count names its scope: this customer, or the shared AWS account.
- Trace and fix each row of table 2.1 (server + web), with a test each. Likely places: `server/src/assurance/`
  (issues, situations, overview, portfolio controllers), header picker in `web/src/app/AppShell.tsx`, counters in `nav.ts`.

**P1 · The new map**
- New `WORKSPACES` in `web/src/app/nav.ts` (section 4); page tab rows never repeat the menu; one tab row max.
- Redirects in `web/src/main.tsx` from every old address. Remove page-level customer pickers; use the header scope.

**P2 · Quiet pages**
- `PageHeader` (in `web/src/app/page.tsx`) becomes one line: title, status chip, scope; explanation in a "?" popover.
- Figure cards only when they say something; all-zero rows collapse to one line ("Nothing waiting").
- Content in the first screen. Long lists page at 50 rows with search (audit, activity, what changed).

**P3 · One home per job**
- One problems queue, one timeline, one ingestion page; AWS down to 5 tabs, no third row; customer page = summary with links.
- Rebuild the remaining old content here on the new template (5b-2, 4c-2, 4d-2, 4e-2/7, 6c-2). These carry write
  flows (AWS drills and operations, change requests): the owner must test writes on the server.

**P4 · Diagrams**
- One map engine for all five map places (today: `web/src/topology/Canvas.tsx`, `web/src/pages/AwsTopology.tsx`, `@xyflow/react`).
- Layered lanes with automatic layout (needs a layout library such as elkjs: **owner's OK required**), health on
  lines and boxes, folding groups, fit to content, small toolbar, side panel on click.
- "As of" time and 24 h replay only where OpsX keeps history; where it doesn't, the map says so (no invented history).

**P5 · Look and feel**
- Home board, clear type scale, tiles of different weights, sparklines, compact / comfortable density.
- Light theme and phone width checked on every page.

---

## 7. Owner decisions needed before P0

1. Approve the new map (section 4), or say what to move.
2. Customer page as a summary with links instead of 8 tabs (recommended).
3. One new library for diagram layout (e.g. elkjs, works with React Flow already used).
4. Order: P0 first, then P1 + P2 together (recommended).

---

## 7a. Progress (Developer 2, 25 Nov)

- **P0 started** (no owner decision needed): one definition of "open problem", scope on every changed figure, AWS
  hygiene apart, Telemetry headline fixed. Details: `V3_PROGRESS.md` "P0". Server-side single API: `OPEN_ISSUES.md` R15.
- **P4 first step without a new library:** topology data trust (`V3_PROGRESS.md` "T1"). elkjs still needs decision 3.
- **P1 first step (no decision needed):** customer and time window in the address; Back/Forward, reload and shared
  links keep them (`V3_PROGRESS.md` "P1a"). The menu restructure still waits for decision 1.

## 7b. Review of the new map (section 4) against the parity matrix — Developer 2, 25 Nov

Coverage check (every area the owner listed has a home):

| Area | Section 4 home | Verdict |
|---|---|---|
| Investigations, SOC operations | Problems | OK |
| Splunk and telemetry | Telemetry; Platforms › Splunk | OK (two homes by design: data vs servers) |
| Customers and services | Customers | OK |
| AWS and infrastructure | Platforms › AWS | OK |
| Topology | Map | OK |
| Changes and approvals | Changes; workflow approvals inside Automation | OK, but the approvals counter must show on both |
| Workflow Studio automation | Automation | OK (separate from UI motion; both stay) |
| Backup, recovery and DR | folded into Platforms › AWS › Backup | **Gap**: parity rows 6.3–6.8 include Splunk backup (6.6), restore rehearsal (6.7) and Splunk migration (6.8), which are not AWS. Under AWS they get lost |
| Reports and evidence | Reports | OK |
| Admin | Settings | OK |

Tradeoffs:
- Fewer entries (24) and one tab row max cut the repeats measured in §2.2. Cost: every moved URL needs a redirect and
  the nav tests change; bookmarks and the owner's muscle memory move.
- Folding Backup & Recovery under AWS hides DR, which is a promise OpsX makes per customer, not an AWS feature.
- Delivery check as a button on a source loses its menu entry; search (Ctrl K) must still find it.

**Recommendation:** approve section 4 with one change: **Platforms › Backup & DR** as its own entry (not under AWS),
so 25 entries. Build P1 in two steps: (1) menu only: new sections, labels and grouping, every URL unchanged, no
redirects, low risk; (2) URL moves with redirects, one section at a time. Nothing is restructured until the owner
approves (decision 1).

## 7c. Patterns kept from the platform research (25 Nov)

Only patterns that solve a measured OpsX problem; no platform's look is copied.

| Pattern (where seen) | OpsX problem it solves | Status |
|---|---|---|
| Select a row or node → side panel with details, the list or map stays (Splunk ES Mission Control finding side panel; Cloudscape split view) | Clicking a problem or a node loses context | Topology already does it (NodePanel); next: the Open alarms queue |
| Entity side panel scoped to the incident's time window, "similar" items with the reason shown (Sentinel incident page) | Related evidence without invented links | For context-aware investigation (task 6): show why something is related, never just "related" |
| Relationship type and direction, one level up and down (Dynatrace Smartscape vertical vs horizontal) | Diagram links without meaning | Hover card now lists each connection with direction and evidence (T1) |
| Links that carry the time range and filters explicitly (Grafana data links, `${__url_time_range}`) | Customer and time window lost on Back/Forward and in shared links | Planned: customer and window in the URL (P1, no decision needed) |
| Filters kept in the URL, property filter for many fields (Cloudscape filter persistence, property filter) | Filters lost on navigation; one-off selects per page | Planned with the tables work |
| Focusable nodes, Enter/Space select, Escape clears, `ariaLabelConfig` (React Flow 12.7+, we have 12.12) | Keyboard and screen-reader use of maps | Custom canvas already does Enter/Shift+Enter; AWS diagram (React Flow) to get `ariaLabelConfig` |

Sources: [Splunk ES Mission Control](https://help.splunk.com/en/splunk-enterprise-security-8/user-guide/8.3/mission-control),
[Sentinel incidents](https://learn.microsoft.com/azure/sentinel/investigate-incidents),
[Dynatrace Smartscape topology](https://docs.dynatrace.com/docs/analyze-explore-automate/smartscape/smartscape-modals/smartscape-view-topology),
[Grafana data links](https://grafana.com/docs/grafana/latest/panels-visualizations/configure-data-links/),
[Cloudscape split view](https://cloudscape.design/patterns/resource-management/view/split-view/),
[Cloudscape filter persistence](https://cloudscape.design/patterns/general/filter-patterns/filter-persistence-in-collection-views/),
[React Flow accessibility](https://reactflow.dev/learn/advanced-use/accessibility). Elastic Security, Sumo Logic Insights,
Wazuh and the Datadog service page were not re-checked this shift.

## 8. Sources

- Cisco, progressive disclosure in security design: https://blogs.cisco.com/security/from-frustration-to-clarity-embracing-progressive-disclosure-in-security-design/
- Splunk, human-centered SOC design: https://www.splunk.com/en_us/blog/ciso-circle/human-centered-soc-design.html
- Microsoft, navigation design basics: https://learn.microsoft.com/windows/apps/design/basics/navigation-basics
- Telerik, tabs in enterprise apps: https://www.telerik.com/blogs/tabs-taboo-turbo-enterprise-apps
- Datadog, service page: https://docs.datadoghq.com/tracing/services/service_page/
- Grafana, service overview: https://grafana.com/docs/grafana-cloud/knowledge-graph/troubleshoot-infra-apps/explore-entity-catalog/service-overview/
- Dynatrace, Smartscape: https://docs.dynatrace.com/docs/platform/smartscape
- Giant Swarm, service graphs: https://docs.giantswarm.io/overview/observability/data-management/data-exploration/service-graphs/
- SAP Design System, object page: https://www.sap.com/design-system/hcm/floorplans-layouts/floorplans/object-page/usage
- Owner's references: Google image searches "SOC dashboard samples" and "engineers dashboard samples" (Torq, SquaredUp, Sumo Logic, Metabase).
