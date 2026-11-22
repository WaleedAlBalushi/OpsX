# D11 · UI information architecture and design specification

Foundation: the shadcn/ui dashboard example (`ui.shadcn.com/examples/dashboard`): `SidebarProvider` + collapsible
`Sidebar` (icon mode), `SiteHeader` with breadcrumb, `SectionCards` KPI row, interactive area chart, `DataTable`
with tabs. Every module uses this one shell and one component set. No module-specific visual style.

## 1. Navigation (14 areas in 5 groups)

| Group | Items | Primary question |
|---|---|---|
| — | **Command Center** | What needs me now, across every customer, and what can't OpsX see? |
| **Operate** | Infrastructure Explorer | What exists, where, and how is it doing? |
| | Operations Studio | What am I changing, is it approved, did it work? |
| | Architecture & Topology | How is it connected, and what does a change affect? |
| | Automation & Playbooks | Which repeatable procedures run, and how did they go? |
| **Observe** | Monitoring & Health | Is it healthy, and is the evidence fresh? |
| | Security & IAM | What is exposed or over-privileged, and who can do what? |
| | SOC Investigations | What happened, and what evidence connects it? |
| | Cost Intelligence | What does it cost, why did it change, what can we save? |
| **Protect** | Backup & Recovery | What is protected, and what is *proven* recoverable? |
| | Workload Migration | What is moving, how far along, and is it verified? |
| **Govern** | Activity & Evidence | Who did what, and can we prove it? |
| | Customers & Integrations | Which customers and environments, and are connections healthy? |
| | Administration & Settings | Users, roles, policies, keys, platform health |

The sidebar collapses to icons (`collapsible="icon"`); groups are `SidebarGroup`s with labels. Badges on items show
counts only for things needing action (pending approvals, broken checks), never vanity totals.

## 2. Global header

`SidebarTrigger` · breadcrumb · **customer scope** (All customers / one, `Command`-based combobox) · environment
filter (account/site) · time range (where the page uses it; disabled with a tooltip otherwise) · **freshness
indicator** ("data 2 min old · 41/46 checks visible") · `Ctrl+K` command palette · theme toggle · user menu.

## 3. Page anatomy (every page)

1. **Header:** title, one-line computed summary sentence (deterministic, each phrase a link), primary action.
2. **KPI row** (`SectionCards`): 3–5 cards. Each card = value + unit + period + context line + trend only when real
   history exists + click target to the filtered list. A KPI with no evidence shows "—" and the reason, never 0.
3. **Primary visual** matching the question: table (inventory), chart (history), graph (relationships), timeline
   (changes), heatmap (coverage), stepper (workflows).
4. **Detail:** `Sheet` drawer for quick inspection; dedicated page for deep work (`/resources/:id`).
5. **Evidence fold:** raw fields, API call, IDs, timestamps, "what this proves / does not prove".

## 4. Data states (one shared `<DataState>` component)

| State | Shown as |
|---|---|
| loading | `Skeleton` matching the final layout |
| empty | What would appear here, why it is empty, the next step |
| partial | Data + `Alert` listing what is missing (denied Regions, collectors failing) |
| stale | Data dimmed + "last fresh 42 min ago" + why |
| error | What failed, whether data is affected, retry |
| not connected | Which connection is missing + "Connect" action |
| simulated / lab | Persistent `Badge` "Lab data" / "Simulated", never removable on that view |

## 5. Status language

Condition: Healthy · Degraded · Broken · Unknown. Evidence: Fresh · Stale · Empty · Denied · Failed · Not
configured. Mobility: Backed up · Restore-tested · Verified · Partially verified · Failed. Every status = icon +
word + colour (never colour alone), with a tooltip explaining the rule that produced it.

## 6. Key screens

| Screen | Layout |
|---|---|
| Command Center | KPI row (open broken, approvals waiting, unverified recoveries, visibility gaps, spend vs budget) → attention queue (one item per root cause: finding → impact → evidence → action) → tabs: changes 24 h / availability / recovery readiness / cost |
| Infrastructure Explorer | Faceted `DataTable` (type, provider, account, Region, customer, tag, health, exposure, backup state), saved views, bulk select → Operations Studio; row → drawer → resource page |
| Resource page | Header with state and actions; sections: health (charts), exposure, storage & backups, cost (AWS granularity stated), changes timeline, dependencies mini-graph, evidence fold |
| Operations Studio | Stepper: select → operation → current state → preview diff → impact & cost → authorization → approval → progress (live SSE) → verification → evidence. Guided mode (explanations) and expert mode (compact) |
| Architecture & Topology | React Flow canvas in a shadcn `Card`; account → Region → VPC → AZ → subnet grouping; layers configured (solid) / inferred (dashed, labelled) / unknown (grey "not read"); health and exposure overlays; click → drawer |
| Backup & Recovery | Readiness table per workload (last backup, last restore test, RPO/RTO target vs measured); drill reports; policy editor |
| Workload Migration | Migration list → migration page: source ↔ destination cards, compatibility report, step timeline with progress and bytes, validation checklist with evidence, cutover/rollback panel, cost and downtime estimate (labelled) |
| Activity & Evidence | Timeline + filters; chain verification badge; export |

## 7. Responsiveness and accessibility

- Breakpoints: ≥1440 full, 1280 laptop, **960 half-screen** (sidebar icon mode, KPI row 2×2, drawers full height),
  720 narrow (tables become cards), 390 phone (read-only views prioritized).
- Keyboard: every action reachable; `Ctrl+K`; `?` shows shortcuts; focus visible; drawers trap focus and restore it.
- Contrast ≥ 4.5:1 in both themes (tokens checked in CI with axe); charts have table alternatives; no motion that
  isn't explaining a change; `prefers-reduced-motion` respected.

## 8. Implementation rules

- `apps/web/src/components/ui` = shadcn generated components (unchanged where possible); `components/opsx` = OpsX
  composites (`DataState`, `StatusText`, `Kpi`, `EvidenceFold`, `AttentionQueue`, `OperationStepper`).
- Theme via CSS variables (shadcn tokens) + OpsX status tokens; light and dark designed together.
- Every page is first built against **recorded real responses** (fixtures from the lab, labelled) in Storybook-style
  visual tests, then wired to the API. No invented numbers in components or demos.
- Benchmark rule (from old OpsX): Command Center + Resource page + Operations Studio are built first and reviewed by
  the owner before other modules are rebuilt.
