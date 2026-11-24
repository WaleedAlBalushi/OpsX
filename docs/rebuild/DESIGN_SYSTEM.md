# Design system (Gate 0 draft, for owner review)

One visual and interaction standard for every workspace. Built on shadcn/ui (already the only UI library in
`opsx-next`); the four Gate 0 prototypes are its first worked example. Reference for discipline, not content:
https://ui.shadcn.com/examples/dashboard and https://ui.shadcn.com/blocks/dashboard.

## 1. Tokens (owner direction 23 Nov: the old platform's palette, from `main` `web/src/styles.css`)

| Token | Dark (default, as in `main`) | Light (`main` `data-theme="light"`) | Use |
|---|---|---|---|
| bg / canvas / card / muted | `rgb(19 26 44)` / `rgb(24 32 53)` / `rgb(32 42 68)` / `rgb(47 59 92)` | `rgb(243 245 248)` / `rgb(235 238 244)` / `#fff` / `rgb(230 234 241)` | page / sidebar / cards / neutral chips |
| fg / fg-2 / muted-fg / dim | `rgb(244 246 250)` / `rgb(206 212 226)` / `rgb(163 172 194)` / `rgb(116 126 150)` | `rgb(32 42 68)` / `rgb(52 62 88)` / `rgb(88 98 122)` / `rgb(125 134 154)` | text levels |
| border / border-strong | white 10% / 18% | navy 10% / 18% | dividers / controls |
| primary / primary-fg | `#00b0b9` / `#0b1222` | same | the one primary action, links, active nav, live dots |
| ok · warn · bad · info | `oklch(0.696 0.17 162.48)` · `oklch(0.769 0.188 70.08)` · `oklch(0.704 0.191 22.216)` · `oklch(0.75 0.11 230)` (light: lightness × 0.78) | | status: text on a 16% tint of itself, always with a word |
| Type | Titillium Web body 14.5 px; Kanit headings (500); Geist Mono for IDs, SPL, timestamps | | |
| Spacing / radius | 4 px grid (`--sp-1…6`); 8 px controls, 12 px cards, 999 px chips | | |

## 1b. Motion (owner direction 23 Nov: "I want movement")

Motion explains state; it never decorates an incident list.

| Motion | Means | Where |
|---|---|---|
| Rise (10 px, 0.5 s, staggered 40–70 ms) | content arriving in reading order | sections, queue rows, timeline |
| Live pulse (teal / green) | evidence is being read now and is fresh | "Live · refreshed", healthy checks |
| Alarm pulse (red) | something is broken right now | Broken chips only |
| Flowing dashed line | data observed moving along a path | data-path links that carry events |
| Still dotted red line + "no data" | flow stopped | data-path links with no events |
| Breathing amber border | suspected, not confirmed | the suspected node |
| Pop (cells), grow (bars) | data drawn from evidence | matrix, licence and progress bars |
| Progress rail + glowing current step | an operation moving forward | operation stepper |
| Fade between tabs / expanded rows | the same object, another view | tabs, expandable rows |

All motion stops under `prefers-reduced-motion: reduce`; states stay readable without it.

## 2. Components (one of each, used everywhere)

| Component | Purpose | Status |
|---|---|---|
| App shell: sidebar (8 workspaces), scope bar (customer, environment, provider, window), search (Ctrl K) | One frame for every page | Exists (shell); scope bar + 8 workspaces new |
| Page header | Title, one-line question or summary, primary actions | Exists (`PageHeader`) |
| `DataState` | loading · empty · error · not-connected · stale · partial · planned · denied | Exists; add `denied` |
| `StatusText`, status chip | Condition and evidence as words + tone | Exists |
| KPI | Value with unit, context and denominator; null shows why, never 0 | Exists (`Kpi`) |
| Issue / case row | Severity · title · customer/service · scope · age · confidence · owner · next | New (prototype 1) |
| Case header (sticky) | Customer, service, problem, scope, severity, first/last seen, owner, state, cause confidence | New (prototype 2) |
| Facts / hypotheses / unknowns | Typed evidence blocks; hypotheses carry confidence, for, against | New (prototype 2) |
| Evidence inspector | The exact query or API call, read time, window, result, source | New (prototype 2) |
| Host × log-type matrix | Patterns across many hosts; filled / outlined / dotted cells + legend | New (prototype 2) |
| Data-path diagram | Source → forwarder → indexer → index → searches with per-node state | New (prototype 2) |
| Timeline | Event lanes with source; correlated ≠ caused stated in place | New (prototype 2) |
| Expected · configured · observed table | Agreement vs configuration vs reality per service | New (prototype 3) |
| Operation stepper | Current → proposed → impact & cost → policy → approval → sent once → read back → evidence | Exists in Operations Studio; prototype 4 is the compact form |
| Evidence fold | L3 raw record behind every L1/L2 view | Exists (`details` blocks) |

## 3. Page templates

1. **Workspace overview**: header · one-sentence summary · KPI row (≤ 4) · prioritized list · secondary panels.
2. **Entity 360°** (customer, resource): identity header · two-answer health · relationships · domain cards ·
   history · contextual operation.
3. **Case room**: sticky case header · tabs (Overview · Affected · Timeline) · evidence and recovery side panel.

## 4. Explanation levels

- **L1** a plain sentence answering the page's question (top of every page).
- **L2** the charts, comparisons, matrices and diagrams that support it.
- **L3** exact raw evidence (query, API call, units, timestamps) behind a fold or in the inspector.

## 5. Interaction recipes

- Tables: sticky header, sort on the primary column, filter chips above, row click opens the canonical page; bulk
  actions only after explicit selection and always recorded.
- Lists over ~8 items collapse to a pattern summary with "show all N".
- Long IDs and sourcetypes: monospace, truncate with full value in `title`, never break the layout.
- Errors explain impact and next action, carry a diagnostic ID, and fold the technical detail; structured pages for
  403, 404, 429, 500, lost connection, unsupported action.
- Actions sit where the problem is; every write goes through the one operation engine and shows its preview.

## 6. Responsive, accessible, calm

- Breakpoints tested: 1440 desktop, 960 half screen, 720 narrow, 390 phone. No horizontal page scroll; wide tables
  scroll inside their own box. (Grids use `grid-cols-1` before their breakpoint: the 22 Nov overflow fix.)
- Keyboard: every control reachable; visible focus; Ctrl K search; Esc closes drawers.
- Contrast ≥ 4.5:1 for text; states distinguishable without colour; `aria-label` on icon-only buttons.
- Motion only for drawers, step progress and loading; honour `prefers-reduced-motion`; none in incident lists.

## 7. Words (carried from `main` `INFORMATION_ARCHITECTURE.md`)

| OpsX says | Meaning |
|---|---|
| Not observed | The check didn't find it in the window it read; not proof it can't happen |
| Not collected | OpsX has no channel or permission to read it |
| Cannot determine | OpsX couldn't run or read the check |
| Verified (recovery) | The required healthy checks passed; the cause may still be unknown |
| Blind spot | Something important OpsX can't verify now, with the reason and the fix |
| Hypothesis | A suggested cause with confidence, evidence for and against; never a confirmed cause |
