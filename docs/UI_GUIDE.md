# OpsX v2 · UI guide

How the web app (`web/src`) is designed and built. Use this before adding or changing any page, so the
result matches without screenshots. When a pattern changes, update this file in the same change.

## 0. Design system (2026-11-07)

`web/src/console/ds.tsx` and the last block of `console.css` are the source of the look. Use these first. Why each exists is
in `docs/UX_REVIEW.md`.

| Need | Use | Rule |
|---|---|---|
| Page title | `Heading` | The title answers the page's question. One line under it |
| A section | `Block` | A heading on the page. Space separates sections, not a box |
| Sections of one page | `ViewTabs` + `useView` | Kept in the address, so a link opens the same view |
| One resource's detail | `Drawer` | Esc closes it, focus returns. Beside the list that opened it |
| A list | `DataTable` | Search, one counted quick filter, sort, groups, first page then "Show all" |
| Technical depth | `Disclosure` | Says what it holds. Never hide the answer, only the working |
| State | `Pill` | Icon and word, never colour alone |
| Summary numbers | `Metric` in `.cx-metrics` | Only if the title doesn't already say it. Never repeat a count |
| Drill down | `DrillRow` | State, meaning, where it goes |
| Rare actions | `MoreMenu` | One primary action stays visible |
| Empty, loading | `EmptyState`, `Skeleton` | Empty says the next step. Loading has the shape of what is coming |
| First-use help | `Hint` | Only source approval, investigation and topology editing. Dismissed for good |
| Diagram | `topology/Canvas` with `fill` | The diagram owns the screen. Inspector opens only on selection |
| Summary that filters | `SummaryCards` | The count and the way in are the same thing. Use above a large table |
| An automated finding | `Finding` | Result word (Warning observed, Evidence supports, Not observed, Cannot determine, Check failed), the evidence, then the query folded |
| Ranked contributors | `RankBars` | Say what the entries are (hosts, sourcetypes, indexes) |
| A word that needs explaining | `Term` with `TERMS` from `meaning.ts` | Shown on hover and focus. Never "Ruled out" for "not found" |
| A Splunk health message | `healthMeaning` / `healthMeaningOf` in `meaning.ts` | Plain sentence first, Splunk's own wording after |
| Charts | `console/TimeChart` | Pass `W={480}` in a drawer |
| A dashboard panel (2026-11-10, modernization) | `Pane` in `console/pane.tsx` on `.op-grid` (12 columns) | Title, `meta` = window · bucket · unit, one `link`, `source` footer. Pick `span` 3–12 |
| A KPI that opens its evidence | `Stat` | Whole card is the link. Value + unit, state pill, one context line, a `Spark` only from complete measured counts |
| Condition over time | `StatusHistory` | One row per resource, one cell per bucket; hatched = no result, dotted = OpsX wasn't checking. Legend always shown |
| "No data" | `NoData` | Says why when OpsX knows (not approved, not connected, nothing recorded) |
| Panel states | `Pane` props `loading`, `error`, `empty`, `stale` | Same four everywhere: error wins, then loading, then empty; `stale` keeps the content with a note |
| Table toolbar (Phase 3) | `DataTable` props `id`, `rowActions`; column `hideable` / `hidden` | "Columns" menu (remembered per browser by `id`), active filters as removable chips, "x of y" count, a row menu with the row's own actions |
| A long form | `FormSection` + `ActionBar` | Numbered sections; the action bar stays at the bottom of the screen with a status note |
| Queue + inspector (Phase 4) | `.iw` layout in `Issues.tsx` | A worklist with one selected item: queue left (keyboard ↑↓), inspector right with the next step; selection in `?sel=` |
| Shell (Phase 3) | `Shell.tsx`, `recent.ts` | Sidebar collapses to an icon rail (remembered); "Recent" lists the last 5 resources opened in this browser; the bell lists what waits for someone, each line opens where it is handled |

**Look:** lines only inside tables. Colour goes on status, data and the one primary action. Corner 6 px. Sizes 11, 13, 14, 16,
20, 22. Spacing 4, 8, 12, 16, 24, 32. Monospace is for code, queries and log lines only. Motion only explains a change:
under 250 ms, none on keyboard actions, reduced for `prefers-reduced-motion`.

**Page rules:** meaning before raw information. Each capability has one home (`docs/INFORMATION_ARCHITECTURE.md`). One page, one question. Nothing appears twice on a page. Problems first. A page should fit one screen
before its depth is opened. The customer and time window are global (`useScope()`). Wrap a page in `TopbarOff` to show it
inside a tab.

Routes: `/` · `/issues` (`situations`, `changed`), `/issues/situations/:id?view=` · `/customers/:id?tab=` · `/telemetry` (`?view=`,
`matrix`, `history`, `volume`, `delivery`, `coverage`, `blindspots`) · `/ingestion` (`detail`, `capacity`) · `/splunk`
(`performance`, `diagnostics`, `searches`, `forwarders`) · `/aws` · `/topology` (`architecture`, `relationships`, `impact`) ·
`/reports?report=` (`kpis`) · `/connections`.

## 1. Principles

1. **Summary first, details on demand.** Every page opens with a level (one state), at most 4 KPI cards, one
   chart or diagram, and "what needs you now". Long lists are cut (top 10, "Show all") or folded in `<details>`.
2. **One page = one primary question**, written as a comment at the top of the page component, with its owner API:
   `// Telemetry · Sources. Primary question: "Is every expected source sending?" Owner API: GET /api/telemetry`.
3. **Real data only.**
   - **Missing is not zero:** a missing value is `null` and is drawn as a gap, hatched or "—".
   - **Old is not current:** a result older than 15 min is *Unknown*, never Healthy.
   - **Never integrated:** something not integrated yet is shown as "not configured", with the next step.
4. **Condition and evidence are separate answers.**
   - **Condition:** Healthy / Degraded / Broken / Unknown.
   - **Evidence:** fresh / stale / empty / integration failed / not configured / never observed.
   - **Precedence:** Broken > Degraded > Unknown > Healthy.
5. **Read-only.** OpsX never changes a customer system. Anything that would is locked behind a security design.
6. **Plain words for SOC engineers.**
   - Say what happened, what it can harm and what to do next.
   - Name the source of every number (a `source` line under charts, a `query` under investigation steps).
   - Label a guess as such ("Hypothesis (not proven)").
7. **Noise is folded, never deleted.** Say what was folded and why, and let people open it.
8. **Verdict, numbers, picture, evidence (2026-11-04).** Every result is read in this order:
   - **Verdict:** the title says what is wrong in at most 8 words ("Down 69% from normal", "Not reporting for 2 h").
   - **Numbers:** in a `FactStrip`, never inside a sentence. Each fact appears **once** on a page.
   - **Picture:** a measured value against a limit is a `LimitBar` (fill = value, tick = limit).
   - **Evidence:** what OpsX checked, one line each (`Checked`), with the full text and query behind "Details".
   - Pages build this from the check's stored numbers (`detail`) with `readResult()` in `facts.ts`, never by
     cutting up the explanation sentence. A new check kind adds its reading to `facts.ts` and a test.
   - **Relevance:** evidence that cannot explain the problem is folded with the reason ("not on the data path").
   - **One primary button.** Secondary actions sit beside it; rare ones go under "More ▾" (`.more-menu`).

## 2. Look

- **Tokens** (`styles.css` `:root`, light theme under `[data-theme="light"]`):
  - surfaces: `--bg`, `--canvas`, `--card`, `--muted`;
  - text: `--fg`, `--fg-2`, `--muted-fg`, `--dim`;
  - borders: `--border`, `--border-strong`;
  - brand: `--primary` (Beyon teal `#00B0B9`);
  - states: `--ok`, `--warn`, `--bad`, `--info`;
  - `--radius` 12px.

  Never use raw colours in components.
- **Fonts:** Kanit for headings (`h1` 26px, `h2` 17px), Titillium Web for text (15px, `.small` 13px), Geist Mono (`.mono`) for numbers, ids, queries and log lines.
- **Tone classes:** `tone-ok|warn|bad|info|muted|fg` for text colour, `bg-*` for fills. Map a condition with `toneOf(condition)` from `kit.tsx`. Unknown and not-checked use `muted`.
- **No coloured card edges or tinted card borders.** State is carried by the badge, a dot or the limit bar; a coloured
  border on every card is noise. Numbers in tables use tabular figures.
- **Colour is never the only signal.** Pair a dot or colour with a label (`StateBadge`, `pill`, a text chip).
- **Pages use the full width** of the screen (no max-width on `.page`); KPI and step grids use `auto-fit` so a row stretches to fill it; customer cards (`.custgrid`) keep their size and add columns instead.
- **Every screen shape must work, in both themes** (checked at 390, 768, 1024, 1440 and 1920 px):
  - **≥ 1024 px:** the sidebar stays in place while the page scrolls (sticky, full height, scrolls inside itself). **Below:** it is a slide-in menu behind the ☰ button (closes on a page change,
    Esc or a tap outside), so a page starts at the top of the screen. The top bar becomes two rows: ☰ + customer
    picker, then the breadcrumb and area tabs, which scroll sideways instead of wrapping.
  - **Tables:** put them in `.flush-table` (or a `.card.flush`). Desktop: sideways scroll if needed. **Phone (≤ 720 px):**
    each row becomes a block, the first cell on top and every other value under its column name (copied from the
    header automatically by `useTableLabels` in `Shell.tsx` — no page markup). So the first column must say what the
    row is, and every header must be a real name.
  - **Touch (≤ 1023 px or a coarse pointer):** buttons, tabs, selects, inputs and chips are at least 40 px tall.
  - **Diagrams and the coverage matrix** keep their minimum width and scroll inside their own card on a phone; no
    other element may stick out of the screen.
  - Grids use `auto-fill`/`minmax` and `flex-wrap`; long text uses `overflow-wrap: anywhere`; `select` and pills never
    exceed their box.

## 3. Page recipe

```tsx
<Topbar crumbs={["Area", "Page"]} tabs={AREA_TABS} actions={…optional} />
<PageHead title="Page" sub="One line: the question this page answers" actions={<primary button>} />
<ErrorNote error={error} />            // error state
{loading && <Loading />}               // loading state
{empty && <Empty icon title action>why it is empty and the next step</Empty>}
<Verdict state title="the answer in ≤ 8 words" facts={[…≤ 4…]}>primary action</Verdict>
<Section title sub>one chart or diagram</Section>
<Section title="Needs you / Worth a look">top items, then "Show all"</Section>
<details> or a folded Section for the rest
<p className="muted small">Source / evidence note</p>
```

- **Layout helpers:**
  - `.split` with `.main-col` (wide) and `.side-col` (narrow);
  - `.stack` (vertical gap) and `.row` (horizontal, wraps);
  - `.toolbar` (filters row);
  - `.custgrid` / `.areabars` for card grids.
- **Every page needs these states:** loading, error, empty (with the next step), stale (say "not current"), and partial (say what is missing).
- **Detail views:**
  - a drawer (`.drawer-back` + `.drawer`, Esc and outside click close it) for raw evidence such as log lines;
  - a separate route for a full investigation (`/issues/:id`) or a situation (`/issues/situations/:id`);
  - a `?tab=` tab for a customer.
- **Proof pages** (Reports, Delivery check) use `Doc` from `Reports.tsx`: a kicker, title, PDF (print) and CSV. A proof
  shows its source, the exact searches, who ran it and when, and its SHA-256 fingerprint.

## 4. Building blocks

**`kit.tsx`**

| Component | Use |
|---|---|
| `Topbar({crumbs, tabs?, actions?})` | Breadcrumb and area tabs, rendered into the shell top bar. Tabs: `{label, to, end?, active?}` (set `active` when matched by `?tab=`) |
| `Section({title, sub, actions, className, style})` | The card for every block |
| `KpiCard({label, value, note, tone, to})` | Summary number; `to` makes it a link |
| `Segmented({options:[{key,label,count?}], value, onChange, label})` | Small switch for filters, time windows and modes |
| `StateBadge({value, label?})` | Condition pill (`none` → "Not set") |
| `Progress({percent, tone})` | Bar against a limit |
| `Bars({points:[{label,value,tone?,tip?}], unit, height, lines?, band?, axis, ariaLabel, maxBars?, onPick?, picked?})` | The only bar chart. `null` = hatched gap; long series are grouped keeping the worst value. Instant **hover card** (label, value + unit, `tip`) by mouse or arrow keys; `onPick` makes bars clickable (e.g. a day → its hours) |
| `Distribution({parts:[{label,n,tone}]})` | One stacked bar plus legend (state shares) |
| `DayStrip({days:[{day,value}], label})` | 14 or 30 small daily bars |
| `Verdict({state, stateLabel?, meta?, title, facts?, children?})` | The top card of a page that answers a question: state line, the answer (≤ 8 words), a `FactStrip`, then actions. Replaces rows of KPI cards; keep `KpiCard` only on pages whose purpose is the numbers (Assurance KPIs) |
| `FactStrip({facts:[{label,value,note?}]})` | The numbers behind a verdict, one strip split by hairlines |
| `LimitBar({value, limit, direction:"max"\|"min", scale?, label, tone?, compact?})` | A value against its limit; `compact` inside table rows |
| `Checked({steps:[{name, state, word?, short, more?, query?}]})` | What OpsX checked: a result word + icon, the short answer, details on demand |
| `Steps`, `KeyValues` | Step lists with icons; key/value list |
| `toneOf`, `timeLabel`, `dayLabel` | Helpers |

**`facts.ts`:** `siemVerdict(condition, notGreen)` and `onDataPath(feature)` (same data-path rule as the server's
situations); `readResult({kind, condition, evidence, detail, value, late_minutes, explanation})` → `{verdict, facts,
limit?}` for every check kind (tests: `facts.test.ts`, `npm test` in `web/`); `duration()`, `firstSentence()`.

**`ui.tsx`:** `PageHead`, `Empty`, `ErrorNote`, `Loading`, `Badge`, and `useLoad(fn, deps)`, which gives `{data, error, loading, reload}`.

**Shared app state**

| Piece | Use |
|---|---|
| `portfolio.tsx` → `usePortfolio()` | Every customer's standing (`GET /api/portfolio`, refreshed every minute), `worstFirst`, `rankOf`, and `typing(e)` so page keys never fire inside a text field |
| `scope.tsx` → `useScope()`, `useInScope()` | Customer picker in the top bar. `null` = all customers. **Every list page filters with `inScope(row.customer_id)`**; shared rows (no customer) stay visible unless `inScope(id, true)`. A per-customer API takes `customerId` from `useScope().scope` |
| `Palette.tsx` | Ctrl+K / `/` search. Add new pages to `PAGES` in `Shell.tsx` |
| `Shell.tsx` | Sidebar groups, live counters, customer links, top bar with the scope picker |

**Common CSS classes**

| Class | Use |
|---|---|
| `.qrow` | Clickable row: dot, `.what` (title + small sub), action |
| `.why-link` | Small outlined "Why? →" button |
| `.chip` | Neutral tag |
| `.pill` | State tag |
| `.alert` / `alert-bad|warn|ok` | Notice box |
| `.btn` (`btn-primary`, `btn-sm`, `btn-dashed`) | Buttons |
| `.flush-table` | Table that bleeds to the card edge |
| `.logrow`, `.loglines`, `.logline` | Log patterns and raw lines |
| `.causemap`, `.cm-col`, `.cm-node` | Cause → harm diagram (issue "Why?"; situation causal chain: root → effects → potentially affected) |
| `.verdict` (`.meta`, `h1`, `.cause`) | The top card of a result page: state line, verdict title, facts, one probable-cause line, actions |
| `.more-menu` (`<details>` + `.menu`) | "More ▾" for rare actions |

Reuse these before adding CSS. New classes go at the end of `styles.css`, built only from tokens.

## 5. Charts and diagrams

- **Bars only** (`Bars`, `DayStrip`, `Distribution`, `Progress`); no new chart library.
- **Every bar explains itself on hover:** give each point a full label (date and/or time, e.g. "Sun, 1 Nov" or
  "14:00–15:00") and a `tip` when the colour means something ("above the even pace", "45% of the allowance").
- **Time window switch** (`Segmented` in the section's `actions`) wherever more history helps: 6 h / 24 h / 7 d for
  checks and servers, 3 h / 6 h / 24 h for live volume, 7 d / 30 d for daily totals. The API takes `hours` or
  `days` from a fixed list; anything else falls back to the default.
- **A period with no record is a gap, never 0** (e.g. a day without licence-log entries). Tiny values read "< 0.01".
- **Every chart has:**
  - a title stating unit and bucket ("Errors per hour");
  - a `sub` with source, window and the gap rule;
  - an `ariaLabel`.
- **Values:** zero is drawn only when it was measured; unknown is `null`. Target and limit lines use `lines`.
- **Diagrams:**
  - read left to right in the direction things flow (data, or harm);
  - draw only links OpsX has evidence for;
  - label the link type in a legend line (e.g. *confirmed / affected now / possible*);
  - make each node a link to its page.

## 6. Wording

- **States:** Healthy, Degraded, Broken, Unknown, Not checked, Not set.
- **Reporting words** for silence checks (host, index, log type): Reporting (Healthy) · Late, needs a check (Degraded) ·
  Not reporting (Broken) · Not watched (customer request). Levels: Critical, High, Standard, Low.
- **Unknown = OpsX cannot tell now.** It is never "OK" and never "down".
- **Name the next step** in empty and setup states ("Next: Run discovery →").
- **Times:** "3 min ago" for freshness, the customer's time zone for customer days, UTC in queries.
- **Units:** MiB (licence) with two decimals under 10, percentages as measured (never rounded up past a threshold).

## 7. Adding a page or feature (checklist)

1. **Owner:** pick the owner area and one API contract. Write the primary question and owner API as the component comment.
2. **Server:** add a read-only controller in `server/src/assurance/…`, register it in `main.ts`, and validate every input (`uuid()`, enums, safe character sets). Splunk searches go in `connectors/` with validated values only (no user text inside SPL), bounded output and a `source` string.
3. **Route:** add the route in `web/src/main.tsx`, the tab in the area's `*_TABS`, and the page in `PAGES` in `Shell.tsx` (search).
4. **Customer filter:** filter with `useInScope()`; pass `customerId` for per-customer data.
5. **Recipe and states:** follow section 3 and every state in it.
6. **Tests:** unit tests for pure logic (`*.test.ts`), smoke checks in `deploy/smoke-test.sh` (happy path, refused input, sign-in required).
7. **Checks:** `npx prettier --write`, `npx tsc --noEmit -p .`, `npm run build` (server and web), `npx vitest run`, `bash deploy/smoke-test.sh`.
8. **Real-data check:** run the new searches on a temporary real Splunk (see memory note "OpsX local verification") and the worker for one cycle with 0 failures.
9. **Notes:** write a progress note in `docs/progress/`, and update this guide if a pattern changed.

## 8. Checking a page without screenshots

Screenshots cost too many tokens. Check pages from code instead:

- **Headless page check** (Playwright, local preview stack on :5290), at 390, 768, 1024, 1440 and 1920 px. Per route, report:
  - console and page errors;
  - `document.documentElement.scrollWidth > clientWidth` (horizontal overflow);
  - any `.card` whose `scrollWidth > clientWidth`;
  - page height (a very tall page means a list was not cut);
  - the count of main blocks;
  - elements sticking out of the screen, and touch targets under 32 px below 1024 px;
  - light and dark.
- **API answers** are checked with `curl`/`call.sh` against the real database or a real Splunk.
- **A screenshot only when the user asks for one,** or when the check above shows a problem that text cannot explain.
