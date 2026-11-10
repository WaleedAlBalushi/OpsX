# OpsX UI/UX modernization (proposal, 2026-11-10)

Owner request 2026-11-10: take OpsX to an enterprise-grade SOC engineering look and feel by combining the strongest ideas of
Shadcn Admin, shadcn/ui, Grafana, TailAdmin and Figma/Dribbble exploration, keeping OpsX's colours and every working
feature. This file is the direction; `docs/UI_GUIDE.md` stays the rulebook and is updated as patterns land.

Status: **Phases 1–4 built 2026-11-10** (owner: all modules in one pass, not step by step). Phase 5 (refinement per module) continues as findings come in.

## 1. What OpsX has today (keep)

- One design system already: tokens in `web/src/styles.css` (`--bg #131A2C`, `--canvas #182035`, `--card #202A44`,
  `--primary #00B0B9`, ok / warn / bad / unknown, light theme), components in `console/ds.tsx` (Drawer, ViewTabs,
  DataTable, Disclosure, EmptyState, Skeleton, Pill, Finding, RankBars, SummaryCards) and `console/deck.tsx` (Card,
  Meter, Segments, DailyBars, DayCurve, HealthStrip, MiniBars), `console/TimeChart` (gaps for missing points).
- A global customer + time-window scope (`useScope()`), Ctrl+K search (`Palette.tsx`), grouped sidebar with customer
  sub-navigation and counters, breadcrumbs + section tabs in the top bar, light/dark.
- The semantic rules that make OpsX different from a template: condition and evidence are separate answers, missing is
  never zero, old is Unknown, connector failure is not a host outage, every number names its source.
- Dependencies stay small: React 19, React Router, lucide icons, @xyflow (diagrams). No CSS framework, no chart library.

**What is weak today** (from the code and the pages): panels have no common anatomy (title, window, unit, source, link
are placed differently per page); the Overview mixes several card styles and leaves its strongest data (state over time)
unused; KPI cards don't open the evidence behind the number consistently; there is no state-over-time view at fleet
level; dense tables and charts look different module to module; the sidebar can't collapse to icons; recent resources
aren't remembered.

## 2. Ideas to adopt, and why

| From | Adopt | Why it fits OpsX |
|---|---|---|
| shadcn/ui, Shadcn Admin (MIT) | Card anatomy (title, big value, badge, one-line footer); sidebar that collapses to icons; command palette as the main search; table toolbar (search, faceted filters, column visibility, row actions, pagination "x of y"); settings as left-tabbed forms | Calm, consistent, accessible components; matches our existing structure (sidebar groups, palette, DataTable) |
| Grafana | **Panel anatomy**: title, description, time window and unit in the header, links menu at the top right; **status history** (one row per resource, colour per state per time bucket); **stat panels**; time picker with relative ranges and refresh; time and scope kept in the URL; drill-down links that carry the scope; explicit "No data" with the reason | OpsX is a monitoring product; engineers read state over time and need to go from a number to its evidence in one click |
| TailAdmin | Dashboard composition: a KPI row, then wide chart panels next to narrow list panels, on a 12-column grid; chart cards whose header holds the range | Uses wide screens well without giant empty areas or tiny cards |
| Figma / Dribbble | Restraint: one accent colour, quiet surfaces, strong type hierarchy, numbers in tabular figures | Professional SOC look, no decoration competing with data |

**Not adopted:** Tailwind, Radix or a shadcn copy-in (a second styling system next to `console.css` and a large migration
for the same result: we take the patterns, not the packages); a chart library (our SVG charts already handle gaps,
limits and estimates honestly); glow, gradients, decorative illustrations; KPIs without a source; "delta %" badges where
OpsX has no measured previous period.

## 3. Global layout and component system

**Shell.** Sidebar with the same groups, collapsible to an icon rail (remembered per browser), active-section highlight,
customer sub-list with state dots, a "Recent" group (last 5 resources opened, per browser), user block at the bottom.
Top bar: breadcrumbs, customer selector, time window (6 h / 24 h / 7 d, plus custom later), refresh, Ctrl+K search,
notifications (open problems, waiting approvals), user menu. Scope and window stay in the URL so links reproduce a view.

**Grid.** 12 columns, 16 px gaps, max width only for forms; dashboards use the full width (large SOC screens), and
collapse to one column under 900 px.

**Components** (built once in `console/`, used everywhere):

| Component | Anatomy |
|---|---|
| `Panel` | Header: title, optional `Term` help, a quiet meta line (window · bucket · unit), right side link or menu. Body. Footer: `Source:` line. States: loading skeleton, empty with next step, no data with reason, error, stale |
| `Stat` (KPI) | Label, state pill, value with unit, one context line ("of 42 expected"), optional sparkline only from measured points, whole card is the link to its evidence |
| `StatusHistory` | Rows = resources, columns = time buckets, colour = worst condition, hatched = no evidence, row label links, legend, bucket size stated |
| `DataTable` (existing) | Add the shadcn toolbar: faceted filter chips, column chooser, row action menu, "x of y" |
| `Drawer`, `ViewTabs`, `Pill`, `EmptyState`, `Skeleton`, `TimeChart`, `Meter`, `DailyBars` (existing) | Kept, restyled to the panel rhythm |
| Forms | Sectioned forms (label above, hint, inline error), a sticky action bar for long forms (Change Management already close) |

**Data visualization standards** (already in `UI_GUIDE.md`, made visible in every panel): unit and window in the header,
legend whenever more than one colour, tooltips with the exact time and value, thresholds and approved baselines drawn,
missing = gap/hatched never zero, simulated data labelled, "No data" explains why when OpsX knows (not connected,
integration failed, never observed, outside retention).

## 4. How modules differ, while staying one product

| Module | Layout it needs |
|---|---|
| Overview | Verdict header, 4 stats, attention list + recent changes, fleet status history, customer matrix, Splunk resources, ingestion focus |
| Customers | Card grid (state, Splunk, coverage, issues, ingestion vs allowance, 7-day state strip); detail = tabs with focused panels |
| Telemetry | Wide tables and matrices first (host × sourcetype), status history, freshness; source drawer → source detail |
| Ingestion & Licensing | Chart-led: daily use vs allowance (existing DailyBars), by index/host/source rank bars, attribution warnings |
| Splunk Operations | Grafana-style panel grid per environment: CPU, memory, disk, queues, search health, diagnostics; "Splunk unhealthy" vs "OpsX can't read it" as different states |
| AWS Operations | Account/region scope bar, inventory table, instance drawer with CloudWatch charts (real metrics only) |
| Issues & Investigations | Two-pane workspace: prioritized queue left, investigation right (timeline, probable cause with confidence, evidence, steps, related, recovery) |
| Change Management | Sectioned form with evidence previews, timeline, delivery log (already built; restyle only) |
| Workflow Studio | Full-screen canvas, node library left, inspector right, run history bottom drawer (already structured; restyle) |
| Reports | Document-like pages, print-ready |
| Topology | Canvas owns the screen, inspector on selection (existing) |
| Administration | Left-tabbed settings, tables with row actions, forms |

## 5. Sequence and risks

1. **Phase 1, this document.** Direction, components, standards.
2. **Phase 2, Overview prototype** (done with this proposal): new `Panel`, `Stat`, `StatusHistory`; Overview rebuilt on
   real APIs plus one read-only endpoint `GET /api/console/overview/history` (worst condition per customer per bucket
   from stored check results). The benchmark for the rest.
3. **Phase 3, shared components and shell:** collapsible sidebar, Recent, notifications menu, DataTable toolbar, form
   sections, panel states. UI_GUIDE updated.
4. **Phase 4, modules** in this order (most used first): Issues, Telemetry, Customers, Splunk Operations, Ingestion,
   AWS, Change Management, Workflow Studio, Reports, Topology, Administration. One push per module.
5. **Phase 5, validation:** route-by-route check light/dark, phone width, keyboard, empty/stale states, performance.

**Risks.** Regressions in pages that aren't touched (shared CSS): keep old classes until a module moves, test each route.
Density vs clarity: panels state their window/unit, but the page must still answer one question first. Data honesty:
no component may invent a value; the history endpoint returns gaps as gaps. Effort: Phase 4 is the large part; each
module is shippable alone.

## 6. Phase 4 as built (2026-11-10)

All modules in one pass. Two kinds of change:

- **One look everywhere** (`console.css`, block "Phase 4 · one look for every module"): the older building blocks every
  module still uses (`.card`, `.dk-card`, `.cx-panel`, page titles, KPI tiles, tables, tabs, forms, empty states,
  customer / source / issue cards) take the Overview panel rhythm: same surface and hairline border, 8 px corners,
  16 px padding, one title size, quiet uppercase labels, tabular numbers, compact rows with hover, sticky table headers,
  focus rings. Applies to Customers, Telemetry, Ingestion, Splunk Operations, AWS, Change Management, Workflow Studio,
  Reports, Topology, Setup and Administration without touching their logic.
- **Structural** where the module needed another layout: **Issues & Investigations** is a two-pane workspace (queue
  broken-first with arrow-key navigation, inspector with cause and confidence, facts, recovery verification, alarms,
  "Open the investigation" and "Request a change"; selection in `?sel=`); every **DataTable** has the Phase 3 toolbar
  (count, filter chips, column memory by `id`); Overview and the shell from Phases 2–3.

Kept as they were (already the layout their job needs): Workflow Studio canvas, Topology canvas, Reports documents,
customer cards (30-day trend), Change Management form and timeline.

Checked on a throwaway stack with a temporary Splunk: 51 routes at 1600 px dark and 390 px light, no console errors,
no blank page, no sideways scroll.
