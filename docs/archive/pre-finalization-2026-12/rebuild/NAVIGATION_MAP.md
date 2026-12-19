# OpsX V3 route and capability map (Phase 1)

The authoritative map of where every capability lives. Written 28 Nov 2026 (Developer 2, Phase 1) from an audit of the
real application: every `<Route>` in `web/src/main.tsx`, every sidebar entry, every tab row and in-page breadcrumb in
`web/src/app/pages/*`, and the contextual links between pages. Status of everything below: **Implemented**. It is not
Locally Verified in a browser yet, and not Server Verified. The owner pulls and tests on the server.

**Source of truth in code:** `web/src/app/nav.ts`, which holds the sidebar, each item's one tab row (`views`),
breadcrumbs (`crumbsFor`), search (`searchPages`) and old addresses (`REDIRECTS`). `web/src/app/nav.test.ts` fails when:
- a route in `main.tsx` has no home;
- a sidebar entry or a view has no route;
- a tab repeats a sidebar destination;
- a redirect leads nowhere or chains to another redirect.

If this file and `nav.ts` disagree, `nav.ts` is right, and you update this file in the same change.

## 00. Final improvements part 5 (12 Dec 2026): Customers is the one portfolio workspace

**This section is the current structure.** It revises part 4 (§0) on two points: the Services section is gone, and a
customer's own server or Splunk is again inside that customer, now at one address with its own breadcrumb.

**Sidebar:** Workspace Home · Customers · Search — Problems Queue · Situations & maintenance — Infrastructure Cloud ·
Fleet map · Recovery & Portability — Changes Change history — Automation Workflows — Reporting Reports — Settings.

**Customers' tab row (`nav.ts` `tabRow`), fleet summaries across every customer:** Customers · Servers · Splunk
(Environments, Server performance, Scheduled searches, Forwarders) · Telemetry (Overview, Volume & quality, Blind spots) ·
Ingestion & licence (All customers, Capacity warnings) · Baselines. They summarise, compare and filter; they never hold
a customer's detail.

| From the summary | Opens (the same page as from the customer) |
|---|---|
| Ingestion & licence, Capacity warnings | `/customers/:id/telemetry?mode=ingestion` |
| Telemetry · its Matrix / History / Delivery buttons | `/customers/:id/telemetry[?mode=matrix\|history\|delivery]` |
| Volume & quality · Blind spots · Baselines | `/customers/:id/telemetry?mode=volume\|blindspots\|baselines` |
| Servers | `/customers/:id/environment/server/:rid?tab=files\|logs\|activity` |
| Splunk | `/customers/:id/environment/splunk/:rid?tab=performance\|health\|control\|diagnostics\|config` |
| Server performance, Scheduled searches, Forwarders (customer name) | `/customers/:id/environment` |

- **Whose resource decides its address, never the path taken.** A customer's: inside the customer. Shared, internal or
  unassigned: `/servers/:id`, `/splunk/:id`, under the matching summary. `/servers/:id` and `/splunk/:id` of a customer's
  resource forward to the customer; a resource opened under the wrong customer goes to its real home.
- One implementation each: `ServerWorkspace` and `SplunkWorkspace` (`inCustomer` only changes the frame and the row style).
- Breadcrumb: Customers › Aster Finance › Environment › aster-splunk; Customers › Aster Finance › Telemetry › Ingestion
  & licence. A link from a summary carries "Back to Ingestion & licence · all customers".
- The header's customer narrows a summary; it never moves you into a customer. On Ingestion it no longer draws a reduced
  copy of the customer's page. Customers without an approved allowance are listed; no recent reading is unknown, never
  "within allowance" (`ingestion-status.ts`).
- Above 24 customers or Splunks the lists start as a table.

**Selected tab:** one look, from tokens `--nav-active-line`, `--nav-active-bg`, `--nav-active-fg` (`app.css`): the sidebar,
`.ox-tab` (a page's one primary row) and `.ox-seg` (secondary rows and small switches). Drawn by `LinkTabs`; a hand-made
`role="tab"` group uses the same class. Don't style a selected tab in a page.

## 0. Final improvements part 4 (12 Dec 2026): one workspace per resource

Revised by §00 where they differ (the Services section, where a customer's server and Splunk open). The older sections below are history where they differ (the sidebar in §2b, the
Customers tab row, "a customer's server opens inside the customer").

### What was wrong (audit of the running platform)

| # | Problem | Cause in code |
|---|---|---|
| A | A customer's Splunk opened **inside** the customer (Customers › Aster › Environment, then a second row Overview · Performance · Health & queues · Control · Diagnostics); a shared Splunk opened its own page; the Splunk list led to the same Splunk by a third path | `EnvironmentPage` redirected a customer's Splunk to `/customers/:id/environment?splunk=` and drew itself `embedded` |
| B | A customer's server opened inside the customer with yet another row (Overview · Files · Logs · Activity), and Files had a third level (Files · Splunk configuration · Effective settings) | `ServerWorkspacePage` redirected to `?server=…&tab=`; `ServerFiles` pills |
| C | The breadcrumb of an embedded Splunk or server said only "Customers › Aster Finance" | embedded pages set no crumb |
| D | Opening a customer set the header's customer filter for every page: Cloud then showed "This AWS account isn't attributed to Aster Finance" and nothing else | `CustomerPage` called `setScope(id)`; every address carried `?customer=` |
| E | The lab AWS account (Aster's, Cedar's and OpsX's own servers) was "Cedar's": every untagged resource was attributed to Cedar | `customerFor` used the account's one linked customer as owner |
| F | Splunk, Servers, Telemetry, Ingestion and Baselines were hidden tabs under Customers, not sidebar entries | `tabRow` on the Customers section |
| G | Playbooks had a sidebar workspace although every playbook runs by itself when a problem opens | — |
| H | Two fleet "explorer" pages (Splunk configuration, Server files) duplicated what each Splunk and server shows | `/splunk/config`, `/servers/files` |

Playbooks: all of them run automatically (`assurance/runner.ts` runs the issue's playbook when an issue opens or gets
worse); the only manual runs are "Re-run" on a problem (`POST /issues/:id/investigate`, engineer and up) and the
catalogue's test run on a past problem (`POST /playbooks/:id/dry-run`). Both kept.

### Navigation map, before → after

Before (11 Dec): **Workspace** Home · Customers (tab row: Customers · Servers · Splunk · Telemetry · Ingestion &
licence · Baselines) · Search — **Problems** Queue · Situations — **Infrastructure** Cloud · Fleet map · Recovery —
**Changes** Change history — **Automation** Workflows · Playbooks · Access — **Reporting** Reports — **Settings** (8).

After: **Workspace** Home · Customers · Search — **Problems** Queue · Situations & maintenance — **Services** Splunk ·
Servers · Telemetry — **Infrastructure** Cloud · Fleet map · Recovery & Portability — **Changes** Change history —
**Automation** Workflows — **Reporting** Reports — **Settings** Add connection · Connections · Integrations & access ·
Automation access · Automatic investigations · Users & roles · Email sign-in · Audit log · Platform health · Lab.

Resource hierarchy, and the one workspace for each:

| Thing | Workspace (canonical address) | Its views (one row) | Reached from |
|---|---|---|---|
| Customer | `/customers/:id/:section` | Overview · Environment · Telemetry · Problems · Changes · Map · Evidence · Setup | Customers, Home, search, any owner link |
| Splunk application | `/splunk/:id?tab=` (old `/infrastructure/:id` forwards) | Overview · Performance · Health & queues · Control · Diagnostics · Configuration (Files · Effective settings · Changes) | Services › Splunk, a customer's Environment, the server it runs on, a problem, search |
| Server | `/servers/:id/:section` | Overview (applications on it) · Files · Logs · Activity | Services › Servers, a customer's Environment, its Splunk, its EC2 instance |
| AWS account | `/aws/accounts` | (Part 3 workspace) | Cloud |
| AWS resource | `/aws/resource/:rowId` | (Part 3) | Cloud, a server's EC2 link, a customer's Environment |
| Problem | `/issues/:id`, `/issues/situations/:id` | — | Queue, Home, a customer, a Splunk |

Every page names what it is above its title: "Splunk application · Aster Finance · runs on aster-splunk-01", "Server ·
Aster Finance", "EC2 instance · eu-north-1a · AWS lab" (`PageHeader identity`). A link from one workspace to another
says where it came from (`Link state={{ from }}`), and the shell shows "Back to Aster Finance · Environment"
(`ContextBar` in `AppShell.tsx`); the browser's Back and Forward keep it.

### Pages removed, consolidated or moved

| Was | Now |
|---|---|
| Customer › Environment › embedded Splunk (`?splunk=`) | The Splunk workspace `/splunk/:id`; the old address forwards with its tab |
| Customer › Environment › embedded server (`?server=&tab=&mode=`) | The server workspace `/servers/:id/:section`; `mode=splunk/effective` forwards to the Splunk's Configuration |
| Server › Files › Splunk configuration / Effective settings | Splunk › Configuration (Files · Effective settings · Changes); the server's Files links there for a `.conf` |
| `/splunk/config`, `/splunk/config/effective`, `/splunk/config/changes` (explorer with a Splunk picker) | Forward to that Splunk's Configuration (or the Splunk list); `/splunk/config/access` stays (Settings) |
| `/servers/files` (explorer with a server picker) | Forwards to that server's Files (or the server list); `/servers/files/access` stays (Settings) |
| Automation › Playbooks (`/playbooks`) | Settings › Automatic investigations (`/settings/playbooks`); findings on every problem and in its side panel |
| Automation › Access | Settings › Automation access (same three views) |
| Customers tab row (Servers, Splunk, Telemetry, Ingestion, Baselines) | Services › Splunk, Servers, Telemetry (Ingestion & licence, Capacity warnings and Baselines are Telemetry views) |
| A customer's Environment drawing every Splunk's full overview | One card per Splunk opening its workspace; shared servers folded behind one line |

### Feature → its one workspace

| Feature | Workspace |
|---|---|
| Splunk health, performance, queues, splunkd diagnostics, start/stop/restart, configuration files, effective settings, configuration changes | Splunk application workspace |
| Server registry facts, how OpsX reaches it, set-up steps, file tree, system and Splunk logs, activity | Server workspace |
| Applications on a server | Server › Overview (Splunk → its workspace; everything the recovery agent found → Recovery for that server) |
| Fleet health of every Splunk, server CPU/disk, scheduler, forwarders | Services › Splunk (global) |
| Every machine, owner, file and command access | Services › Servers (global) |
| Telemetry overview, volume, blind spots, ingestion, capacity, baselines | Services › Telemetry (global); one customer's matrix, history, delivery: that customer › Telemetry |
| Automatic investigation of a problem | The problem (steps, evidence, Re-run) and its side panel (conclusion) |
| Playbook catalogue and test run | Settings › Automatic investigations |
| Who owns an AWS resource | The resource (owned by / shared / internal / unassigned, with the evidence); the account's Ownership box |

### Header filters: where each applies

Rule (`nav.ts` `headerControls`, the same rule in the scope provider for data): the customer filter exists only on fleet
lists split by customer; elsewhere it is neither shown nor applied, and the address carries no `?customer=`. A choice is
remembered and comes back on those lists. Opening a customer no longer changes it.

| Page | Customer filter | Time window | Its own filters |
|---|---|---|---|
| Home, Queue, Situations, Telemetry views | yes | yes | — |
| Splunk list and its views, Servers, Change history and change requests, Fleet map views, Reports, Search | yes | no | status, search |
| A customer's workspace | no (the customer is the page) | yes | per section |
| One Splunk, one server, one problem, one change | no | no | — |
| Cloud (all AWS views) | no | overview only | provider, account, Region, resource type |
| Recovery & Portability | no | no | its own customer, server, kind, state filters |
| Settings, Automation | no | no | — |

When the customer filter narrows a page, the line under the header says "Showing Aster Finance and the shared
infrastructure it relies on · Show all customers", so a short list is never mistaken for the whole fleet. The filter is
a view of the page only: what a user may see is still decided by the API (customer scope per user, fail closed).

### Ownership of AWS resources (migration `202612311400_aws_account_ownership.sql`)

An account is **dedicated** (one customer), **shared** or **internal**; existing accounts became shared. A resource's
owner comes from evidence, in this order: an approved tag rule; the OpsX server registered on that instance (its
customer, or shared/internal by its `ownership` tag); a dedicated account's customer. Otherwise it is **unassigned**,
never guessed. Admins change an account in Cloud › Accounts › Ownership (`PATCH /api/aws/accounts/:id/ownership`,
audited). Everything that attributed by account (resource page, a customer's AWS resources, AWS problems, activity log,
operations, change targets, server suggestions) reads the view `aws_account_owners`.

## 1. Rules

| Kind | Used for | Drawn as |
|---|---|---|
| **Navigation** | A primary destination: a question an engineer comes to answer | Sidebar item (a section with one item is a direct link; in the icon rail, a flyout) |
| **View** | A distinct view of the item you are on | The page's one tab row (`ViewTabs`, from `views`); never a copy of sidebar entries |
| **Filter** | The same list narrowed (status, source, customer, time) | Pills or chips inside the page; customer and time window are global in the header |
| **Object** | One thing: an alarm, a situation, a customer, a resource, a change | Its own page under the item that lists it; the breadcrumb ends with its name (`useCrumb`) |
| **Contextual** | A link from one page to another capability's home | A link or button that opens the canonical page, carrying scope; never an embedded copy |
| **Action** | Something you do (new change, new workflow, run, approve) | A button on the page that owns it; also in search |

- One home per capability. Other pages link there; they don't embed a second copy.
- Customer and time window are global (header). They stay in the address (`?customer=`, `?hours=`), so Back, Forward,
  reload and shared links keep them. Every link and redirect keeps them: the scope provider adds them to any address
  without them, and `Redirect` copies the old query string.
- A page whose data isn't split by customer or by time says so: the header greys that control with a note
  (`usePageControls`).
- Shared resources (a shared Splunk, the AWS account) are labelled "Shared", never counted as one customer's.
- Breadcrumb: section › item › view, then the object's name. The current page is not a link. On a phone only the last
  two crumbs show.

## 2. What changed in Phase 1 (audit findings → fix)

| # | Problem found | Fix |
|---|---|---|
| N1 | **Delivery check** was a Problems sidebar entry *and* a Telemetry tab; the sidebar highlighted Problems while the page showed Telemetry tabs | One home: Telemetry › Sources › Delivery check (tab). Removed from Problems |
| N2 | **Technical baselines** was a Telemetry sidebar entry *and* a Connections view | One home: Telemetry › Baselines. Removed from the Connections views |
| N3 | **Scheduled** and **Change history** were separate sidebar entries for the same change list | One entry, Change requests, with a status filter (Waiting · Scheduled · History). Old URLs still work |
| N4 | **Servers & access, Allowed commands, API integrations** were three Automation entries for one concern (what automation may reach) | One entry, Access, with three views |
| N5 | Sidebar **customer list** repeated the header's customer switch and the Customers page | Removed. Customers: header switch (scope), Customers page (list), search (Ctrl K lists customers worst first) |
| N6 | **AWS network map** lived in AWS › Explore › Map, apart from the other five diagrams | One home: Map › Topology › AWS network (`/topology/aws`). `/aws/explore?view=map` and `/aws/topology` redirect there with their `focus`/`region` |
| N7 | Each page kept its own tab list, which drifted from the sidebar (Telemetry, Splunk, Topology, Ingestion, AWS, Connections) | Tab rows come from the registry (`ViewTabs`) |
| N8 | Four pages kept unused tab lists that repeated the sidebar (Investigations, Reports, Operations, What changed) | Deleted |
| N9 | Object pages drew their own breadcrumbs with old names ("Investigations › Open alarms", "Automation Studio", "Customers / Customer 360°", "AWS › Command Center › Investigation") | One breadcrumb in the header, from the registry; pages only name the object |
| N10 | Header showed the section name and question but not where you are inside it | Breadcrumb (section question as its title) |
| N11 | Old components embedded in V3 pages could draw a second breadcrumb and tab row under the header (`Topbar` portal) | Off everywhere except `/classic/*` (one switch in the shell) |
| N12 | Redirects were 14 hand-written routes and dropped the query string | One `REDIRECTS` map; the query string (customer, window, filters) is kept |
| N13 | What changed's source filter was lost on reload and couldn't be linked to | Source filter is in the address (`?source=AWS`) |
| N14 | Search offered a hand-kept list of "extra" pages | Search lists every sidebar item and every view from the registry, plus actions |
| N15 | *(server test)* Delivery check had no tab row: opening it dropped the Telemetry tabs | Uses the Telemetry frame |
| N16 | *(server test)* Telemetry Matrix/History and four Topology views had a customer picker in the brief that wrote the same `?customer=` as the header switch | Picker only when no customer is chosen ("Choose a customer"); the header switch is the one control |
| N17 | *(server test)* An immediate in-page redirect (`/aws/topology`, other AWS `MOVED` paths) was undone on first load: the scope provider re-wrote the old address with `?customer=&hours=` after the redirect | The scope provider skips the fill when the browser has already moved on (`web/src/scope.tsx`) |
| N18 | *(server test)* On a phone the breadcrumb started with a stray separator | The separator hides with the crumbs before it |

Nothing was removed: every page, view and old address still opens, in its new home.

## 2b. The sidebar (final improvements part 1, owner 11 Dec)

Static, muted headings with every entry visible under them; nothing folds. One icon per entry. The page you are on is
lit (a teal edge light, a soft teal fill and the brightest text); a page with no entry of its own lights its
section's first entry. Open by default; folded to the icon rail it keeps tooltips and counts.

WORKSPACE Home · Customers · Search — PROBLEMS Queue · Situations & maintenance — INFRASTRUCTURE Cloud · Fleet map ·
Recovery & Portability — CHANGES Change history — AUTOMATION Workflows · Playbooks · Access — REPORTING Reports —
SETTINGS Add connection · Connections · Integrations & access · Users & roles · Email sign-in · Audit log · Platform
health · Lab & scenarios (by role).

## 3. Map: section → item → views

| Section (question) | Item | Views (tab row) or filter | Route(s) | Objects under it |
|---|---|---|---|---|
| **Home** (What needs me now?) | Shift board | — | `/` | — (problem preview: `?open=`) |
| **Problems** (What is wrong, why, is it fixed?) | Queue | — | `/issues` | Alarm `/issues/:id` |
| | Situations & maintenance | — | `/issues/situations` | Situation `/issues/situations/:id` (its own views: understand, evidence, recovery…) |
| | *AWS problems (no entry)* | — | — | AWS investigation `/aws/investigate/:id`; breadcrumb links to the AWS Command Center that lists them |
| **Customers** (What did we promise, what proves it?) | Customers | — (cards / table switch) | `/customers` | Customer 360° `/customers/:id` (Overview, Setup; old `?tab=` addresses open their views) |
| **Telemetry** (Is every source sending, within allowance?) | Sources | Sources · Matrix · History · Volume & quality · Blind spots · Delivery check | `/telemetry`, `/telemetry/{matrix,history,volume,blindspots,delivery}` | Source `/telemetry/source/:customer/:type/:name` (own views) |
| | Ingestion & licence | All customers · Customer detail · Capacity warnings | `/ingestion`, `/ingestion/{detail,capacity}` | — |
| | Baselines | — | `/connections/baselines` | — |
| **Platforms** (Is every Splunk and AWS environment healthy?) | Splunk | Environments · Server performance · Splunk diagnostics · Scheduled searches · Forwarders | `/splunk`, `/splunk/{performance,diagnostics,searches,forwarders}` | Splunk environment `/infrastructure/:id` (own views: Overview, Performance, Health & queues, **Control** (Phase 2)) |
| | Search studio (Phase 3) | Search · Library · Macros · Runs · Access | `/splunk/search`, `/splunk/search/{library,macros,runs,access}` | a batch of results `?batch=` |
| | Configuration (Phase 4) | Explorer · Effective · Changes · Access | `/splunk/config`, `/splunk/config/{effective,changes,access}` | `?splunk=&path=` (a file), `&edit=1` (your draft of it), `?conf=&stanza=&app=` (effective) |
| | Server files (ADR-0015) | Explorer · Access | `/servers/files`, `/servers/files/access` | `?server=&path=` (a file on that server) |
| | AWS | Command Center · Explore · Security · Cost · Accounts & Access | `/aws`, `/aws/{explore,security,cost,accounts}` | Resource 360° `/aws/resource/:rowId` |
| | Backup & DR | — | `/aws/recovery` | — |
| **Map** (How is it connected, what does a problem reach?) | Topology | Fleet · Architecture · Telemetry flow · Impact · Dependencies · AWS network | `/topology`, `/topology/{architecture,flow,impact,relationships,aws}` | node panel (`?node=`) |
| **Changes** (What changed, who did it, did it work?) | Change history (11 Dec: replaces Change requests, Operations and Timeline in the sidebar) | All changes · Shared with me · Sent by me | `/changes` (`/activity`, `/issues/changed` redirect here) | a change opens in place; Send to manager |
| | *Change requests (no entry; for critical work)* | *filter:* Waiting for a decision · Scheduled · Decided | `/changes/requests`, `/changes/{scheduled,history}` | Change `/changes/:id`, new `/changes/new`, edit, decide `/changes/decide/:token` |
| | *Operations queue (no entry; production and critical approvals)* | (area pills inside) | `/aws/operations` | operation drawer |
| **Automation** (What runs by itself, did it work?) | Workflows | — | `/workflows` | Workflow editor `/workflows/:id` |
| | Runs & approvals | — | `/workflows/activity` | — |
| | Playbooks | — | `/playbooks` | — |
| | Access | Servers & access · Allowed commands · API integrations | `/workflows/{servers,commands,integrations}` | — |
| **Reports** (What can we prove for a period?) | Reports | — | `/reports` (`/reports/kpis`, `/kpis` redirect here; response times moved to Situations) | — |
| **Settings** (Connections, people, platform) | Connections | Onboarding & doctor · Manage · Notifications · Integrations | `/connections`, `/connections/{manage,notifications,integrations}` | — |
| | Users & roles (admin) | — | `/admin/users` | — |
| | Email sign-in (admin) | — | `/admin/email` | — |
| | Audit log (lead, admin) | — | `/admin/audit` | — |
| | Platform health (lead, admin) | — | `/admin/platform` | — |
| | Lab & scenarios | — | `/lab` | — |
| | *My account (user menu)* | — | `/account`, `/account/mail/callback` | — |

Counts: 10 sections, **27 sidebar entries** (was 32, plus a list of customers), at most **one tab row** per page (a pill group inside a panel for a sub-view, e.g. AWS Security views, AWS Explore views).

## 4. Capabilities with more than one entry point (contextual, one home)

| Capability | Canonical home | Other places that link to it (never embed it) | Context carried |
|---|---|---|---|
| Splunk / telemetry problem | Problems › Queue → alarm page; situation page | Home queue (side preview → full page), Customer 360° overview, Source page "Alarms & evidence", Splunk environment | `?customer=`, problem id |
| AWS problem | `/aws/investigate/:id` | Home (AWS conditions), AWS Command Center, AWS Security › Investigations | account id (`?account=`) |
| Customer | `/customers/:id` | Header switch (scope, not navigation), Customers list, search, posture cards on Home | customer id |
| AWS resource | Resource 360° `/aws/resource/:rowId` | AWS Explore inventory, AWS Command Center, AWS investigation, topology node, search | row id |
| Splunk environment | `/infrastructure/:id` | Splunk environments, Home path diagram, Customer 360°, header Splunk pill | environment id |
| Telemetry source | `/telemetry/source/...` | Sources, Matrix, Blind spots, alarm page | customer, type, name |
| Every diagram | Map › Topology (6 views) | Customer 360° (architecture link), Resource 360° "Show in diagram" (`/topology/aws?focus=`), AWS Regions "Open its map" (`?region=`) | customer, focus, region |
| Cross-source change timeline | Changes › What changed | AWS Explore › Changes (account-wide CloudTrail explorer: who changed what in AWS, deeper than the timeline), AWS Security › Security changes (security-relevant subset) | `?source=`, window |
| Change requests | Changes › Change requests | Change form from an AWS operation, workflow approval, email decision link (opens OpsX + MFA) | change id |
| Delivery check | Telemetry › Sources › Delivery check | Customer 360° evidence view | customer |
| Splunk service control (status, start, stop, restart, logs) | Splunk environment › Control (`/infrastructure/:id?tab=control`) | Situation › Recovery › "Splunk control" (`&situation=`), operation drawer, Changes › Operations | splunk id, situation |
| Running a saved or ad-hoc search on one or several Splunks | Platforms › Search studio › Search | Situation › Recovery › "Searches run" › Search studio (`?connection=&situation=`), Library › Open in Search, Runs › a batch | search id, Splunk id, situation, batch |
| Splunk macros (read; changes through approval) | Search studio › Macros | operation drawer (Changes › Operations) | Splunk id |
| A Splunk server's configuration files, logs and effective settings (read-only) | Platforms › Configuration › Explorer / Effective | Effective › a source file opens in Explorer (`?splunk=&path=`) | Splunk id + file path |
| Proposing a change to a local .conf file, its approval, result and rollback | Configuration › Explorer › Edit; Configuration › Changes | operation drawer (Changes › Operations) | Splunk id + file path / operation id |
| Any server's files, contents, owners and permissions (read-only) | Platforms › Server files › Explorer | — | server id + path |
| From a problem to the configuration that can explain it | Investigation › Investigate › Configuration to check | → Configuration › Effective (`?conf=&stanza=&app=&run=1`) or Explorer (`?path=`); Splunk environment page and EC2 Resource 360° → Splunk configuration / Server files | situation's Splunk + issue kind/subject |
| Approving an operation (AWS or Splunk) | Changes › Operations (operation drawer) | Splunk Control › Last actions, change request page | operation id |
| Baselines | Telemetry › Baselines | Customer 360° › Setup (that customer's baseline settings) | customer |
| Ingestion detail | Telemetry › Ingestion & licence | Customer 360° old `?tab=ingestion` view | customer |
| Who did what in OpsX | Settings › Audit log (leads; the security record) | Activity log is a different question: events from monitoring, Splunk, AWS and OpsX for engineers. Not a duplicate | window |

## 5. Old addresses (redirects, query string kept)

`/coverage`, `/packages/*`, `/telemetry/coverage` → `/telemetry/blindspots` · `/telemetry/licence` → `/ingestion/detail`
· `/telemetry/siem`, `/siem` → `/splunk` · `/siem/performance` → `/splunk/performance` · `/siem/diagnostics` →
`/splunk/diagnostics` · `/siem/searches` → `/splunk/searches` · `/siem/topology`, `/infrastructure/map` → `/topology` ·
`/infrastructure` → `/splunk/performance` · `/infrastructure/logs` → `/splunk/diagnostics` · `/kpis`, `/reports/kpis` →
`/reports` · `/activity`, `/issues/changed` → `/changes` (Change history).
In-page: `/aws/{network,compute,storage,monitoring,changes,resources,activity,templates}` (AWS `MOVED`),
`/aws/explore?view=map` and `/aws/topology` → `/topology/aws`, Customer 360° `?tab=telemetry|aws` → the section scoped to
that customer, `/changes?id=` → `/changes/:id`. `/classic/*` keeps the old OpsX pages for comparison (no sidebar entry).

## 6. Known limits (not done in Phase 1)

- Topology's Architecture, Flow, Impact and Dependencies views and Telemetry Matrix/History need one customer: with
  "All customers" in the header they ask for one (the same global `?customer=`); once chosen, only the header switch shows.
- AWS Command Center, Explore, Security, Cost and Accounts show the whole AWS account, so the header greys the customer
  and time controls there. That is by design until Phase 5's cost attribution.
- Customer 360° still has three customer-scoped views reachable by old `?tab=` links (ingestion, Splunk, topology).
  The tab row shows them only while open.
- Server browser pass, 28 Nov on `1273a2a`: 55 pages: breadcrumb, active sidebar section, one tab row, no old top bar,
  no sideways scroll; 8 old addresses redirect with their query; 7 object pages name themselves; tab and breadcrumb
  clicks keep customer and window; Back/Forward step through tabs; phone 375 px on 8 pages. Fixes N15–N18 followed.
  Light theme was not re-checked visually (Phase 1 added only the breadcrumb, which uses the header's tokens).
