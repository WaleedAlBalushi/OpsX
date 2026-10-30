# OpsX Design System & UX Engineering Rules

**Status:** Mandatory design specification for future UI work.  
**v2:** the current web app is built by [`docs/v2/UI_GUIDE.md`](../v2/UI_GUIDE.md); the principles below still apply, the v1 file and component names do not.  
**Created:** 2026-10-14 based on the implementation in `frontend/src/Workspace.tsx`, `frontend/src/workspace.css`, and feature workspaces.  
**Audience:** Frontend contributors, AI coding assistants, SOC Engineering reviewers and product owners.

> **The problem this document prevents:** Adding a feature must *not* create a new giant card, another topbar, a duplicate dashboard, extra sidebar link without purpose, random colors, another CSS theme, or a page overloaded with raw evidence. OpsX must remain navigable as its feature set grows.

## 1. Design philosophy

**OpsX is an operational decision workspace, not a wall of graphs.** The UI should answer, in order:

1. What requires attention?
2. Which customer, service, pipeline stage or component is affected?
3. How reliable/recent is the evidence?
4. Why is this conclusion justified (expected vs actual)?
5. What should the engineer inspect next?

A new widget is worthwhile only if it helps one of those steps. A readable empty state is better than a meaningless visualization.

**Hierarchy rule:** Portfolio -> Customer -> Service -> Device -> specific Finding/Ticket/Evidence. Navigation must mirror this hierarchy, not show every metric in Overview.

## 2. Information architecture: own each feature in ONE place

| Scope | Primary question | Canonical route | Presentation |
|---|---|---|---|
| Overview | What needs attention across all customers? | `/` | 3–4 meaningful KPIs, a priority queue and one simple cross-service view |
| Customers | Which customer/service needs investigation? | `/customers`, `/customers/:customerId` | searchable portfolio, services/devices/issues tabs |
| Service | Which pipeline stage, dependency or service check is problematic? | `/customers/:id/services/:envId/:serviceId` | pipeline + topology, focused tabs for monitoring/incidents/evidence |
| Device | What is known about this component? | `/customers/:id/devices/:deviceId` | identity, measured history, linked issues, expected/actual evidence |
| Customer Tickets | Which persistent incidents require engineering action? | `/tickets`, `/tickets/:id` | filterable issue list -> one investigation detail |
| Assets | What inventory is configured/discovered? | `/assets` | inventory; link to scoped device detail where possible |
| Internal Platform | Are OpsX/Splunk lab Docker services measurable and healthy? | `/platform` | platform asset graph, real six-hour CPU/RAM, internal findings |
| Internal Issues | What platform-related issues are being handled? | `/platform/tickets` | separate internal ticket flow |
| SIEM | What does the Splunk *index/platform* telemetry show? | `/siem` | integration selector, flow diagram, scoped trends and diagnostics |
| Lab | What is happening in the BOTSv3 simulation? | `/simulation-lab` | customer selector, simulated flow, queue trends, recovery timeline |

**Do not:** put CPU charts, raw Splunk diagnostics, ticket forms and a full device dependency diagram on the home Overview because the code is already available. Link to the owner screen.

Before adding a feature ask: Is it an overview signal, a customer detail, a service detail, device detail, platform insight, SIEM metric, or lab control? If no existing screen owns it, propose the information architecture first.

## 3. Page composition template

Each feature page follows this layout:

```text
[Shared sidebar] [Global toolbar / breadcrumb]
                 [Context breadcrumb + concise page heading]   [1 primary action]
                 [Optional 2–4 decision-relevant summary metrics]
                 [Tabs only if 3+ coherent subsections]
                 [ONE primary visualization/list relevant to selected tab]
                 [Selection-dependent inspector OR one supporting visual]
                 [Contextual evidence, history, troubleshooting on demand]
                 [Small provenance/freshness/simulation note]
```

The shell (`Workspace.tsx`) owns the sidebar, toolbar, theme, navigation and page viewport. **Feature components must not insert their own global topbar or main sidebar.** Legacy `.app > .topbar` remnants should be retired incrementally; the shell currently hides them for compatibility.

**Visual budget guidelines, not absolute laws:**

- Overview: ideally **four or fewer top KPI cards**, one prioritized investigation list, and at most one broad pipeline/coverage visualization before scrolling.
- Detail screens: top metric strip ≤4; one main chart/diagram per tab or ≤2 related charts next to each other.
- Prefer a single focused content area over nested card-inside-card-inside-card patterns.
- Prefer summaries of 5–8 items with "View all" linking to a proper list; long data belongs in a filtered/paginated table or separate page.
- Charts are large enough to read axes; never squeeze five tiny charts into a row.
- One primary CTA per content block; secondary actions quiet and contextual.

## 4. Navigation and disclosure

**Global sidebar** is reserved for independent workspaces (Overview, Customers, Assets, Customer Issues, Infrastructure, Internal Issues, SIEM, Simulation Lab). **Do not add a sidebar entry for a single metric, a check rule, a one-customer graph or a settings fragment.**

**Tabs** partition material under one entity. A service's six tabs are Pipeline, Topology, Devices, Monitoring, Incidents, Evidence. A device's four tabs are Overview, Metrics, Issues, Evidence. A ticket opens a dedicated detail route. Avoid both tabs and accordions for the same hierarchy.

**Drill-down:** clicking a node/card/issue either updates one clear inspector or routes to a detail page; never silently mutates unrelated cards elsewhere. Preserve back navigation and scope. Deep links must work after browser refresh. Selections should reset correctly on entity change.

**Progressive disclosure:** user sees status, concise reason and source first; detailed expected/actual JSON, logs, provenance, history and troubleshooting behind `Evidence` tab, expandable details or inspector. Huge `<pre>` blocks are prohibited on overview. Keep raw JSON formatted, bounded and copyable when needed.

## 5. Component and data conventions

Use or extract a small shared library for:

- `PageHeader(title, eyebrow, description, primaryAction, breadcrumbs)`;
- `KpiCard(label, value, context, target, freshness)`;
- `StatusPill(value, confidence?)`;
- `EntityList`, `IssueRow`, `EmptyState`, `ErrorState`, `LoadingState`, `StaleNotice`;
- `ChartPanel(title, source, period, unit, evidenceMode, children)`;
- `DiagramPanel(title, direction, scope, meaningOfEdges, children)`;
- `EvidencePanel(expected, actual, confidence, observedAt, evaluatedAt)`.

**Existing reality:** current October implementation uses per-screen CSS classes (`op2-*`, `svc-*`, `di-*`, `ic-*`, `sa-*`, `sl-*`, `tc-*`). These work but repeat tokens and patterns. New work should **not** create a further style namespace without first checking for reusable components. Incrementally consolidate instead of rewriting all screens at once.

**Canonical data access:** `frontend/src/lib/api.ts` prefixes `/api`, Vite proxies `/api` to `localhost:3000`. UI must not use direct PostgreSQL queries or vendor credentials. Prefer shared TypeScript API models over duplicate local shapes. Preserve abort controllers, loading/error behavior and refresh cleanup. **Do not assume every endpoint returns an array**: e.g. customer tickets return `{summary,issues}`.

## 6. Colors and theme tokens

Current shell reference from `frontend/src/workspace.css`:

| Role | Dark shell value | Meaning |
|---|---|---|
| App canvas | `#090f19` | Page background |
| Sidebar | `#0d1522` | Navigation surface |
| Toolbar | `#101927` | Persistent header |
| Main panel | `#152235` | Cards/panels |
| Border | `#243348` | Subtle structure |
| Main text | `#eaf0f9` | Primary text |
| Muted text | `#8698b0` | Secondary context |
| Accent | `#65ddbf` | Selection/action/focus |

The shell already defines `--shell-bg`, `--shell-sidebar`, `--shell-toolbar`, `--shell-panel`, `--shell-border`, `--shell-text`, `--shell-muted`, `--shell-accent`. Future shared tokens should unify pages onto those rather than adding unrelated accent colors.

**Status semantics (not decoration):** `HEALTHY` green/teal, `WARNING` amber, `CRITICAL` red, `UNKNOWN`/`STALE` neutral grey, `AT_RISK` and `DEGRADED` service-level rollups with their own labels. Do not color arbitrary cards green because a data request succeeded. Do not style a `RUNNING_UNVERIFIED` asset as verified healthy. Never make red/amber the sole status signal: include text, relevant icon and/or accessible description. Reserve intense color for meaningful action/incident state.

**Light mode:** the existing product uses `:root[data-theme="light"]`. Every new component must be tested in dark AND light themes. Verify backgrounds, text, inputs, chart grid/tooltips, map/node labels, separators and hover/focus states. The feature-level overrides should not fight the global theme button rules.

## 7. Spacing, typography and layout

Recommended standardized **future** scale (implementation should gradually centralize CSS variables; not all current pages conform):

- Base spacing unit: `4px`; spacing steps `4 / 8 / 12 / 16 / 24 / 32 / 48px`.
- Page header gap ~20–28px; major section separation ~24px; card internal padding ~16–24px.
- Border radius: 8px for controls, 10–12px for panels; choose one radius per component type.
- Font hierarchy: page title ~28–34px desktop (24px mobile); section title ~16–18px; body ~13–14px; metadata ~11–12px. Avoid micro-font for substantive incident reasons.
- Max content width follows shell (`min(1660px, 100%)` and viewport padding). Do not add arbitrary 1500px wrappers within it.
- Major grids: `repeat(auto-fit, minmax(...))`; meaningful stacked fallback at ≤1050px, ≤900px navigation breakpoint and ≤620px mobile. Tables scroll only when needed; long strings `overflow-wrap:anywhere`.
- Maintain readable line length, one label/value pattern, aligned axes and sufficient whitespace. A large empty zone is acceptable if it prevents noise.

**Contrast/accessibility target:** normal text contrast >=4.5:1 and meaningful UI/state contrast >=3:1 where applicable; keyboard focus clearly visible. Treat numerical values and labels as semantic HTML, not colored divs only.

## 8. Charts: mandatory evidence rules

Use **Recharts** (already installed) and only when a comparison over time/distribution materially helps a decision. Every chart must have:

1. An explicit question/title (e.g., "Collector pending events over 6 hours").
2. Named source: endpoint/metric and simulation or observed mode.
3. Correct unit (`%`, events, MB, GB/day, count, seconds); zero vs missing distinction.
4. Time range, timezone presentation and aggregation method (e.g., *latest sample per 5-minute bucket*).
5. Tooltip with exact timestamp and numeric unit; legible axes; legends for multiple series.
6. Freshness notice and last observed time when the user might mistake old data for current health.
7. Gaps where readings are absent; `null` stays `null`, not `0`. Do not interpolate across missing data (`connectNulls={false}` by default).
8. Stable empty/error/no-data states that don't fake smooth curves.
9. Appropriate metric interpretation and safety note.
10. Bounded data / downsampling before mounting very large series; progressive rendering for larger history.

**Existing time windows (current code):** Device measurements use a bounded 24h lookback and up to 80 samples per metric/mount; Internal infrastructure history uses last 6h with latest observation per 5min bucket; SIEM uses last 6h/5min sampled recorded rolling 15min diagnostic counts and rolling **24-hour license bytes**; Simulation Lab uses last 6h/5min sampled queue depth and a **cumulative** HEC delivered counter. **A rolling value is NOT a per-bucket increment**, and a cumulative counter is NOT a per-minute rate. Chart caption must say so.

**Do not invent:** healthy baseline flatline, interpolation, missing values, target prices, timestamps, anomalous alerts or causality. Live Docker metrics, BOTSv3 replay metrics and Splunk-wide metrics must have distinct source labels and no cross-scope mixing. Avoid pie charts for critical-vs-unknown ratios without total sample context. Choose line for time, bars for categories/rank, simple indicators for one current scalar; favor tabular comparison when numeric precision matters.

## 9. Diagrams: mandatory relationship rules

Use **React Flow** for complex interactive nodes; simple `<div>` step flows for static ordered stages. Every diagram must make clear:

- whether it is **configured/modelled**, **simulated**, or **actually observed/discovered**;
- what each arrow means and which direction it travels;
- the data source and scope (customer/service vs shared SIEM vs internal Docker);
- whether the absence of an edge is meaningful or just incomplete baseline;
- whether a node's status is latest current assurance or a historical result;
- how to select the node and see detailed evidence;
- limitations (dependency impact is potential, HEC delivery does not establish indexing, simulated VPN isn't physical tunnel).

**Service topology:** edges represent `DEPENDS_ON` from the data model, rendered to clarify upstream -> downstream required-by flow. Do not infer link health from node health. A red upstream node is not automatically a confirmed outage of every dependent node.

**Infrastructure architecture:** current graph references known Docker services and **hard-coded lab dependency labels**, not network auto-discovery. New environments must not silently reuse these names/edges as ground truth.

**Simulation flow:** represents historical BOTSv3 -> logical Collector -> logical Transport -> HEC -> OpsX assurance, not a real customer network. Queue status is measured at Collector and Transport; display other nodes as context only (no invented confidence badges).

If relationships are not known, show a sparse graph + "Not modeled" instead of drawing a complete-looking flow.

## 10. Tables, lists, forms and tickets

- Every list over ~15 rows needs meaningful filters/search and eventual pagination or virtualization.
- Ticket list: identifier, affected scope, severity/state, short reason, timestamp; clicking opens detail. Ticket detail: timeline, ownership/actions, notes, links to affected device/service. Do **not** duplicate full ticket history in Overview.
- Forms require visible labels, validation, disabled/loading/feedback states, accessible keyboard order. Confirm destructive actions. Keep engineer identity separate from arbitrary free-text names once auth is introduced.
- Show the difference between *incident*, *finding*, *event*, *observation*, *integration status* and *ticket*; these are not interchangeable.

## 11. Semantic health and freshness

Keep separate fields for status, confidence, measured time, evaluated time, sample age and source. Important distinctions:

| Signal | Correct interpretation | Incorrect interpretation |
|---|---|---|
| No observation / outdated evaluation | `UNKNOWN`/stale for current state | Healthy because no alert |
| Connector fails | Data collection may be unavailable | Customer host down |
| Docker container running, no health check | Running/unverified | Healthy application |
| HEC accepted BOTSv3 batch | Delivery succeeded to HEC | Indexed event searchable |
| Splunk `_internal` ERROR count | Needs classification | Confirmed customer outage |
| `len(_raw)` estimate | Approximate replay/ingestion volume | Official paid license consumption |
| Modeled dependency path | Potentially affected | Proven root cause |

**Do not use `Date.now()-evaluatedAt < 5min` as sole proof of *observation* freshness.** Confidence and evidence timestamps have to be checked, and display labels must say "recent evaluation" if that's all known.

## 12. Responsive and accessible behavior

Test at **1440px desktop**, **1024px laptop**, **768px tablet**, **390px phone**, plus keyboard-only navigation. Sidebar collapses at desktop and becomes an overlay/mobile menu. All deep tables/diagrams must remain inspectable with horizontal scrolling or pan/zoom. Tooltips alone cannot hold required information. Add visible focus styles, labels for control buttons, meaningful `aria-label`s on icon-only controls, no text-only status conveyed exclusively by color. Provide reduced-motion-friendly transitions when introducing animations.

## 13. Anti-patterns — never repeat

1. Placing *all customer data, all source metrics, SIEM diagnostics, history, raw JSON and tickets* in one component.
2. Adding a new global sidebar item for a check whose natural owner is the service/device Monitoring tab.
3. Duplicating the same chart on overview, customer, service and device with slightly different names.
4. Creating a new CSS color scheme, font family or huge card grid for one feature.
5. Using placeholder/random metrics to fill a blank chart or showing stale "Healthy" as live.
6. Claiming a modeled/fake transport as a real VPN or connector reachability as SIEM indexing success.
7. Showing raw API JSON by default or dumping 20+ warnings into a single panel.
8. Adding an attractive but noninteractive/nonsemantic diagram that doesn't answer an operational question.
9. Shipping an unverified route, broken breadcrumb, disabled control with no reason, or a chart without a unit/source.
10. Copying legacy early-mock UI instead of using the October routed shell.

## 14. Feature-design recipe (every PR/change)

Use this mini-spec **before writing JSX**:

```text
Feature:
Primary user question:
Owner route and tab:
What changes in existing navigation, if anything:
Required API/data model and scope:
Evidence provenance and age:
Status/confidence semantics:
Primary interaction (select, navigate, filter, compare):
Main visualization, if justified:
Summary KPIs (max 4) and linked deeper details:
Empty, loading, error, stale and partial states:
Responsive and theme design:
User-facing safety disclaimers:
Tests + doc locations to update:
```

**Reusable screen sketch:**

```text
Header: "Ingestion Assurance" + service breadcrumb + refresh
KPIs: expected cap, estimated current volume, usage %, last measurement
Tabs: Overview | Sources | History | Evidence  (only if material exists)
Main visual: one labeled usage trend with cap line, if trustworthy data exists
Context: selected source / metric inspector, not another giant section
Evidence: per-rule expected/actual and connector confidence, collapsed by default
```

## 15. Review checklist (blocking)

- [ ] One primary operational question; correct scope/owner route.
- [ ] Uses shared shell; no extra toolbar/duplicate global menu.
- [ ] No meaningless cards or duplicate metrics; ≤4 summary KPIs unless justified.
- [ ] Tabs or inspector contain deeper data; no raw JSON wall.
- [ ] Source, unit, timestamps, simulation mode and status meaning are accurate.
- [ ] Charts show missing data as gaps and label rolling/cumulative values.
- [ ] Diagram arrow semantics, configured-vs-observed, and selection behavior are clear.
- [ ] Dark/light theme and 390/768/1440 layouts checked; no clipped labels.
- [ ] Keyboard navigation, accessible labels, focus and contrast checked.
- [ ] Loading, empty, stale, partial and error states are meaningful.
- [ ] Route-level build/manual smoke and relevant tests pass.
- [ ] API/schema/provenance and these docs updated if affected.

**Enforcement:** Reject or revise a UI change failing these criteria even if screenshots look visually impressive. Engineering clarity and trustworthy evidence beat decorative density.