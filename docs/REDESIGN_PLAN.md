# OpsX product redesign: understand → investigate → decide → act → verify

Status: **iteration 2 built 2026-11-18** (§11; the first benchmark was rejected for visual quality). Earlier: benchmark built 2026-11-18 (owner decisions: all §9 accepted; Ask OpsX fixed questions first, assistant later). Command Center, Resource 360° workspace and the complete operation flow are ready for owner review on the real account; no other module is redesigned until then.
Rule learned from the reverted 2026-11-10 modernization: one benchmark first (AWS Command Center + Resource 360°),
owner approves it, then roll out module by module. No module is redesigned before the benchmark is accepted.

## 1. What is wrong today (measured in the code)

| Problem | Where | Evidence |
|---|---|---|
| One resource is split into many places | Resource 360° | 9 tabs, ~28 sections; the story (health, cost, security, backup, changes) must be rebuilt by clicking |
| Everything has equal weight | AWS Overview | 5 cards of the same size; findings, counts and badges compete; no "what next" |
| Evidence shown first | Security, Cost, Accounts | raw API names, usage types, policy JSON and IDs in the main view (Cost alone has 19 sections) |
| The same issue repeated | Security | one open SSH rule shows once per group, per instance and per finding source, with no relation drawn |
| The box is the only shape | all AWS pages | `Card` used for inventories, timelines, relationships and trends alike |
| Setup in the daily path | Accounts & Regions, Control Center | wall of permissions, doctors and JSON on the page people open every day |
| Each module invents its own patterns | 72 pages | different filters, drawers, empty states and action placements |
| Numbers you can't click | everywhere | a count rarely opens the filtered list behind it |

Kept: the evidence model (source, time, AWS / OpsX / inferred / unknown), honest empty and denied states, every
existing feature. Nothing is removed; it moves to the right level.

## 2. Principles

1. **Three levels on every page.** L1 conclusion (a sentence and a few figures); L2 investigation (charts,
   breakdowns, relationships, comparisons); L3 evidence (exact AWS data, IDs, API, timestamps), only on request in an
   evidence inspector. L3 is never removed, only folded.
2. **Shape follows the question.** Inventory → table; relationships → graph; changes → timeline; coverage → heatmap;
   history → chart; a single fact → a sentence. No chart without real history; gaps stay gaps.
3. **Every figure is a door.** Clicking a number opens the filtered evidence behind it, in place.
4. **Act where you look.** Actions live in a context drawer next to the thing, with preview, impact, approval and
   verification (the existing operations path).
5. **Say what we know and what we don't.** Each result carries source, account, customer (or "unattributed"),
   freshness, period and units, confidence, coverage; denied = unknown, never zero.
6. **Summaries are computed, not written by AI.** Plain sentences are built from counts and rules
   ("3 instances running; 3 attached volumes have no snapshot"), each phrase linked to its evidence.

## 3. Design system changes (shared, `web/src/console/`)

| New / changed | Purpose | Replaces |
|---|---|---|
| `PageSummary` | L1: title, one computed sentence with linked phrases, 3–5 key figures, freshness and coverage line | heading + description + tile row |
| `Figure` | a number with unit, period, trend (only when history exists) and a click target | `dk-tile` |
| `AttentionQueue` | prioritized, grouped items: finding → impact → evidence → action → verify; one item per root cause, with what it affects | lists of badges |
| `ContextDrawer` | resource or finding details and actions without leaving the page; tabs inside are few and named by question | page jumps, several drawers |
| `EvidenceInspector` | L3 fold: raw fields, API call, IDs, timestamps, copy, "what this proves / what it doesn't" | inline JSON, mono walls |
| `Explorer` | one table pattern: search, facet filters (chips), column chooser, saved views, row actions, counts | per-page filter forms |
| `TrendChart`, `Breakdown`, `Timeline`, `CoverageHeatmap`, `RelationGraph` | the five visual shapes, all with honest gaps and units | ad hoc charts and lists |
| `StateText` | state as icon + word in the text flow; colour badges only for real priority | most coloured pills |
| Layout tokens | type scale (page 24 / section 16 / body 14 / meta 12), 8-px spacing grid, max line length, 2 surface levels | mixed sizes, nested boxes |
| Breakpoints | 1440 desktop, 1280 laptop, **960 half-screen** (sidebar collapses to icons), 720 narrow | today's tab and card wrapping |

No new UI library and no Tailwind (decided 2026-11-10: patterns, not packages). Charts stay in our own SVG components.

## 4. AWS information architecture (9 tabs → 7)

| New section | Contains | From today |
|---|---|---|
| **Command Center** | L1 situation, attention queue, cost position, important changes, availability and backup readiness | Overview + Activity summary |
| **Explore** | views of the same data: Inventory · Map (topology) · Health · Cost; Resource 360° opens in place | Resources, Architecture & Topology |
| **Security** | investigations grouped by root cause; identities and permissions; source status (GuardDuty etc.) | Security & IAM |
| **Cost** | spend, trend, forecast, budgets, contributors, increases with "what changed", savings | Cost & Optimization |
| **Recovery** | protected / unprotected / recoverable, freshness, restore tests, plans with a dependency view | Backup & Recovery |
| **Operations** | queue and approvals, templates and migration, permission requests | Resources › Operations, Templates & Migration |
| **Accounts & Access** | one compact row per account; guided setup; permissions by service group; JSON only in the inspector | Global Accounts & Regions, Control Center setup |

Activity stays the global Activity Log (`/activity`); per-resource history lives in Resource 360°.

## 5. Benchmark pages

### 5.1 Command Center (`/aws`)

```
 AWS · Stockholm lab account · read 3 min ago · 41 of 46 checks visible (4 denied, 1 to investigate)
 ┌───────────────────────────────────────────────────────────────────────────────────────┐
 │ 3 instances are running normally. 3 attached volumes have no snapshot, SSH is open to   │  ← computed sentence,
 │ the internet on 3 instances, and 4 inventory checks are denied (visibility unknown).    │    each phrase links
 └───────────────────────────────────────────────────────────────────────────────────────┘
  Running 3/3   Needs attention 3   Spend this month $45.72 (before credits) ▲   Backup ready 0/3   ← Figures (click)

 Needs attention (by priority, one item per cause)          │ Cost this month
  1  SSH open to the internet · 3 instances, 1 group  ▸     │  daily bars (real days only) · budget line
  2  No snapshot · 3 volumes on 3 instances           ▸     │  biggest: EC2 compute 71% · EBS 18%
  3  4 inventory checks denied · visibility unknown   ▸     │  ▸ why did it change?
                                                            │
 What changed (24 h, important first)                       │ Availability & recovery
  timeline: security-group rule added · instance stopped…   │  instances ●●● running · status checks ok
                                                            │  backups: 0 of 3 recoverable (none tested)
```

Each queue item opens the investigation drawer (§5.3). Without history, the trend area says so instead of drawing.

### 5.2 Resource 360° (`/aws/resource/:id`), one page instead of 9 tabs

```
 opsx-splunk-01 · EC2 t3.large · eu-north-1a · Splunk indexer (tag Role) · owner: customer Aster (tag rule)
 Running · status checks passing · read 2 min ago                    [Start] [Stop] [Reboot] [Snapshot] [More ▾]
 ─────────────────────────────────────────────────────────────────────────────────────────────────
 Health (24 h)  CPU ▁▂▃▂  network ▁▁▂  disk ▂▂  memory: not collected (needs the CloudWatch agent)
 Exposure       SSH 22 open to 0.0.0.0/0 via sg-web ▸   Splunk 8089 from 10.0.0.0/16
 Storage        2 volumes · 500 GiB · last snapshot: never ▸ Create snapshot
 Cost           EC2 compute in this account $32.10 this month (AWS bills per service, not per instance)
 Changes        timeline: 3 changes in 7 days ▸
 Depends on     mini relation graph: subnet → route → IGW · volumes · security groups ▸ open map
 ▸ Evidence (all fields, API calls, raw configuration, AWS Config history)
```

Actions open the existing request drawer, extended with an **impact preview** (known dependencies from
`resource360.ts` `dependencyOf` and OpsX monitoring links; "unknown" when not proven).

### 5.3 Investigation drawer (used by Security, Command Center, Recovery)

`Finding` (plain sentence) → `Impact` (what it affects, which customer) → `Evidence` (what AWS proves, what is
unknown; L3 fold) → `Recommended action` (an operation, or a permission request if blocked) → `Verify` (the read-back
or check that will show it is fixed).

## 6. The other AWS pages (after the benchmark)

- **Security:** queue grouped by root cause; four labelled sources (AWS security services · OpsX configuration rules
  · verified exposure · potential exposure) plus unknown; each AWS security service shows its real status (enabled,
  not enabled, denied by IAM, denied by SCP *only where proven*, e.g. GuardDuty).
- **Cost:** L1 spend / trend / forecast / budget; contributors breakdown; increases with a "what changed" link to the
  resource changes in that window; usage types and units (GB-month explained) in the inspector.
- **Recovery:** readiness map (coverage, freshness, last success, tested restore, RPO/RTO) per protected resource;
  guided plan builder in steps instead of one long form; plan dependency view.
- **Explore › Map:** the topology with zoom, grouping (account → Region → VPC → subnet), filters, trace path, and
  exposure overlay; click → Resource 360° drawer; only AWS-proven links drawn solid, inferred ones dashed and labelled.
- **Accounts & Access:** one row per account (customer, Regions, auth, coverage "41 of 46", restricted, last sync,
  operation tiers); setup as a stepper (connect → verify identity → discover → monitor); denied checks by service
  group; a "request access" generator that produces the one narrow statement an admin must add.

## 7. Operations and IAM

- Existing operations (start / stop / reboot / tags / snapshots / images / resize / volumes / rules / restore tests /
  deploys) move into the context drawer with impact preview.
- **IAM view (read-only, now):** roles, attached policies, last used, and "what this role can do" vs "what OpsX
  needs" (diff).
- **IAM changes (later, separate `iam` tier, off by default, critical):** the role's policy contains an explicit
  **Deny on `OpsX-*` roles and on `iam:*` for itself**, so OpsX can never widen its own permissions; SCPs are shown,
  never bypassed.
- **Blocked action → permission request:** exact missing action, the narrow statement to add, who must add it, and an
  Activity Log record. Never a silent retry with other credentials.

## 8. Interaction ideas (A–F): recommendation

| Idea | Verdict | How |
|---|---|---|
| A Universal command (Ctrl+K) | **Yes, in the benchmark** | extend the existing `Palette.tsx`: resources, findings, pages, and "start operation…" (opens the preview, never runs directly) |
| E Context drawer | **Yes, core pattern** | one `ContextDrawer` for resources and findings |
| F Smart summaries | **Yes, in the benchmark** | deterministic sentence builders per page, each phrase a link |
| D Impact preview | **Yes, with operations** | dependencies + monitored services in every preview; unknown stated |
| C Guided investigation | **Yes, after benchmark** | the investigation drawer chains finding → evidence → action → verify |
| B Ask OpsX | **Later, needs a decision** | phase 1: a fixed set of questions answered by real queries with links ("which instances have no verified recovery?"); free text with an LLM only if you choose a provider, because it sends data outside OpsX (ADR needed) |

## 9. Decisions needed from the owner

1. **The reference dashboard** you mention isn't in this conversation; please send it (image or link).
2. Agree the **7-section AWS structure** (§4) and the benchmark pair (Command Center + Resource 360°).
3. **Real-data validation:** I can only test with throwaway data. To compare old vs new on your real account, either
   send screenshots of the current pages, or give me read access (the SSH key / a read-only OpsX user over the tunnel).
4. **Ask OpsX:** fixed questions first (no external service), LLM later only after an ADR?
5. Confirm the working rule: benchmark → your review → then one module at a time, each with before/after.

## 10. Order of work and acceptance

1. Design-system primitives (§3) + half-screen breakpoint. 2. **Benchmark:** Command Center, Resource 360°,
investigation drawer, Ctrl+K resources/actions. → **owner review with before/after on the 10 acceptance workflows.**
3. Security, Cost, Recovery, Explore (Inventory/Map/Health/Cost), Accounts & Access. 4. Operations polish (impact
preview, permission requests, IAM read view). 5. Rest of OpsX, one module at a time: Overview, Issues, Customers,
Change, Activity, Telemetry, Ingestion, Splunk, Topology, Workflow, Reports, Setup.

Acceptance (owner's §15), each checked on the real account: situation in ~10 s; find any resource in ≤ 2 steps;
one resource page answers health / cost / security / backup / history; a security finding understood without raw
output; a cost increase investigated visually; missing backups found and a remediation started; restrictions
understood without JSON; supported operations done without the AWS console; usable at 960 px; evidence always one
click away.

## 11. Iteration 2 (owner review 2026-11-18: benchmark rejected for visual quality)

### Audit of the frontend foundation

| Generation | Files | Used by | Decision |
|---|---|---|---|
| v0 helpers | `ui.tsx` (`useLoad`, `ErrorNote`, `Loading`, `PageHead`, `Kpi`) | 68 pages | keep `useLoad`/`ErrorNote`/`Loading`; retire `PageHead`/`Kpi` as pages are rebuilt |
| Kit | `kit.tsx` (`Topbar`, `KeyValues`, charts) | 47 pages | keep `Topbar`, `KeyValues`; charts move to `console/` |
| Console v1 | `console/ui.tsx` (`Heading`, `Panel`, `Pill`) | 36 pages | retire gradually (replaced by `ops.tsx` `Section`, `StateText`) |
| Signal Deck | `console/deck.tsx` + `dk-` classes in `console.css` (925 uses) | 37 pages | retire gradually; no new use |
| Console DS | `console/ds.tsx` (`DataTable`, `Drawer`, `ViewTabs`, `Disclosure`) | 33 pages | **canonical** for tables, drawers, tabs |
| Operations DS | `console/ops.tsx` + `ops.css` | benchmark | **canonical** for page structure, summaries, queues, diagrams, charts |
| Tokens | `styles.css` `:root` | all | **canonical**; type scale and spacing added as tokens, not another layer |

Rule: new or rebuilt pages use only tokens + `ops.tsx` + `ds.tsx` (+ `TimeChart`). No new stylesheet layer; `ops.css`
is the one component stylesheet and old classes are deleted when their last page is rebuilt.

### Three concepts (renders: `docs/redesign/concept-*.png`, with representative lab structures)

| Concept | Command Center | Resource 360° | Strengths | Weaknesses |
|---|---|---|---|---|
| **A · Situation Room** | the most urgent situation dominates: title, confidence, its real network path, next actions in a rail; other situations as tiles; context (spend, availability, recovery) below | relationship canvas (gateway → route → subnet → VPC → instance → groups, volumes, role, OpsX) with an inspector | priority is unmistakable; shows *why* visually; actions next to the problem; scales by collapsing nodes | one situation at a time on top; needs good path data |
| **B · Living Map** | the account map is the canvas; problems are overlays (exposure, backups, health, cost) | the same map focused on one resource | best for "how does it fit"; one mental model everywhere | weak at priorities; hundreds of resources need clustering; slow to read for beginners |
| **C · Decision Queue** | ranked inbox of decisions + a case view (finding → impact → evidence → act → verify) | resource as questions (exposed? healthy? backed up? …) | best investigation flow; very clear for beginners | little sense of the whole environment; resource view stays text-led |

**Recommended and built: A**, taking B's relationship canvas for Resource 360° and C's case view for the investigation
page (`/aws/investigate/:id`, also the Security page's default view). B's overlays are the direction for Explore › Map.
