# OpsX design language

The rules every OpsX page follows. If a page and this file disagree, this file wins; if this file is
silent, follow the closest pattern here and add the rule to this file in the same change.

Product rules still come first (`AGENTS.md`): no data is never Healthy, an integration failure is not a customer
outage, condition and evidence quality stay separate answers, a cause is a hypothesis until a person confirms it,
acknowledged is not recovered, no fake data.

---

## 1. Principles

1. **Answer first.** The top of every page says, in one sentence, what is happening and what to do next. Numbers and
   lists support that sentence; they never replace it.
2. **One shape per kind of information.** A queue looks like a queue, a trend like a chart, a path like a path.
   Never a grid of identical boxes. If two panels look the same, one of them is the wrong shape.
3. **Context travels with the eye.** Scope (customer), time window and evidence freshness are always visible and
   always apply to the whole page.
4. **Preview, don't navigate.** Selecting a thing opens its preview beside the page. A full page is one click further,
   never the first step.
5. **Honest by construction.** Unknown has its own look. Hypotheses have their own colour. Estimates say "estimate".
   Missing values are a dash with a reason, never 0.
6. **Quiet chrome, loud signal.** Navigation, headers and borders stay calm so that a Broken item is the loudest thing
   on the screen.

## 2. Layout

```
┌──────┬─────────────────────────────────────────────────────────────┐
│ rail │ top bar: scope segments · freshness pills · search           │
│ 68px ├─────────────────────────────────────────────────────────────┤
│      │ BRIEF: count orb · severity · one-sentence headline ·        │
│      │        hypothesis line · primary action · summary chips      │
│      ├──────────────────────────────┬──────────────────────────────┤
│      │ primary work (7 of 12)       │ context (5 of 12)            │
│      │ e.g. ranked queue            │ e.g. customers, AWS          │
│      ├──────────────────────────────┼──────────────────────────────┤
│      │ explanation (path, pulse)    │ capacity (ingestion, cost)   │
└──────┴──────────────────────────────┴──────────────────────────────┘
                                          side preview slides in from the right
```

- **Grid:** 12 columns, 22 px gap. Primary work spans 7, context spans 5. Under 1180 px every panel spans 12.
- **Content width:** max 1560 px, padding 28 px (16 px on a phone).
- **Order on a phone:** brief, primary work, context, explanation, capacity. The rail becomes a top strip.
- **No page title + paragraph.** The brief replaces it. A page without an urgent item still gets a brief
  ("Nothing needs you", with the calm variant).
- **No repeated tab rows.** One level of tabs at most under the brief; sub-views are segmented controls inside the
  panel that owns them.
- **Navigation comes from one registry** (`web/src/app/nav.ts`, map in `docs/frontend/navigation.md`): sidebar =
  primary destinations; the tab row = the `views` of the item you're on (`ViewTabs`), never a copy of sidebar entries;
  a status split of one list is a filter, not tabs; an object page sits under the item that lists it and names itself
  in the header breadcrumb (`useCrumb`). Pages never keep their own tab list or breadcrumb.

## 3. Colour

All colours come from the existing tokens (`web/src/styles.css`, mapped for Tailwind in `web/src/app/app.css`).
Never write a hex value in a page; use the token or the Tailwind class.

**World: "Delivery lines" in OpsX colours.** The OpsX night navy in three steps
(page < panel < row), the deepest navy for the rail, the brand teal as the accent and the line colour, and each
customer's delivery drawn as a line with stations (section 6a). Pages use the screen up to 1840 px wide.

| Role | Token | Tailwind | Used for |
|---|---|---|---|
| Rail | `--rail` (deepest navy, both themes) | inside `[data-sidebar]` | the navigation rail only |
| Page | `--bg` | `bg-background` | the page behind panels (navy) |
| Panel | `--canvas` | `bg-sidebar` | panels, drawer |
| Raised | `--card` | `bg-card` | rows, nodes, tiles inside a panel |
| Hover / selected | `--muted` mixed | `bg-accent` | hover; selected adds a primary ring |
| Border | `--border`, `--border-strong` | `border`, `border-input` | hairlines only, never heavy |
| Text | `--fg`, `--fg-2`, `--muted-fg` | `text-foreground`, `text-muted-foreground` | body, secondary, labels |
| Accent | `--primary` (#00B0B9 dark, #00838A light for 4.5:1) | `bg-primary`, `text-primary` | one primary action per view, selection, focus, an observed-working hop on a delivery line |
| Broken | `--bad` | `text-status-bad` | a promise is not met now |
| Degraded | `--warn` | `text-status-warn` | working, outside what was approved |
| Healthy | `--ok` | `text-status-ok` | met, with fresh evidence |
| Unknown | `--dim` / `--muted-fg` | `text-status-unknown` | no or stale evidence |
| Info | `--info` | `text-status-info` | neutral facts, links in charts |
| Hypothesis | `--shadow` (purple) | `text-hypothesis` | probable causes, suspected links, "not confirmed" |

Rules:
- Status is **never colour alone**: every status has a shape (section 5) and a word.
- Red and amber appear only on things that are wrong. Decoration never uses status colours.
- The accent appears at most once as a filled button per view.
- Both themes work from the same tokens; test light and dark.

## 4. Type

| Use | Font | Size / weight |
|---|---|---|
| Headline (brief) | Geist (`font-heading`) | 26 px, 500 (21 px on a phone) |
| Panel title | Geist | 16 px, 500 |
| Big number | Geist | 20–30 px, 500, tabular |
| Body | Geist (`font-sans`) | 15 px, 400 |
| Label, meta | Geist | 12–12.5 px, muted |
| IDs, times, counts, data | Geist Mono (`font-mono`) | 11.5–12.5 px |

- One family (Geist) for the interface, Geist Mono for figures and identifiers. Hierarchy from size and colour; 600
  only for rare emphasis.
- Sentence case everywhere, no uppercase tracked labels.
- Radii: controls 8–10 px, rows 10 px, panels 14 px. Buttons press to 0.97; transitions name their properties.
- Numbers that change are tabular (`tabular-nums`).

## 5. Status shapes

| State | Shape | Notes |
|---|---|---|
| Broken | filled diamond, red | |
| Degraded | filled triangle, amber | |
| Unknown | dashed hollow circle, grey | stale evidence too |
| Healthy | filled circle, green | |
| Recovering | open green ring, slowly turning | not verified: never drawn as Healthy |

The same shapes appear in rows, chips, nodes, scope segments and the drawer header (component `StatusPip`).

## 6. Components

Each has one job. Build new pages from these; add a new component only when none fits, and document it here.

- **Rail** — icon navigation, 68 px. Tooltip on hover/focus, badge for counts that need action. Current section
  filled with the accent tint.
- **Top bar** — sticky. Breadcrumb (section › item › view › object; the section's question as its title), scope segments (each with its worst status pip and a count), freshness pills (green beat when
  fresh, dashed when unknown), search. Applies to the whole page.
- **Brief** — the answer. Count orb (ring = share broken), severity word, where (customer · area · mode), one-sentence
  headline, hypothesis line with the purple "Hypothesis" tag, one primary action, summary chips (each with a pip and
  a definition on hover). Background: a faint radial tint of the worst status over the panel colour.
- **Priority queue** — ranked rows: status spine on the left edge, pip + title, tags (customer, area, state), the
  probable cause in one line prefixed "probably", age in mono, impact bar ("N more may be affected"). Row hover
  shifts 2 px; selected row gets the primary ring. Click opens the side preview.
- **Posture card** — one per customer: pip, name, mode (Live / Onboarding · no alerts sent), problem count, four area
  cells (Telemetry, Splunk server, Service, Infrastructure), check bar (healthy / failing / unknown), 14-day ribbon
  (share of checks healthy per day) with a readout line that follows the hover. Click scopes the page.
- **Path diagram** — source → collection → Splunk → OpsX. Nodes take the status look; links are solid green with a
  moving dot when data flows, dashed purple where OpsX suspects the break, dashed grey where OpsX has no check.
  Labels on links carry evidence ("98 KB / 15 min", "read 5 m ago").
- **Bar chart against a limit** — daily bars, a dashed limit line labelled with its value, bars over the limit in amber,
  today hatched ("so far"), missing days dashed and labelled "no entry", projection as a short amber tick
  marked "low confidence". Readout line follows the hover.
- **Pulse lanes** — one lane per source, red down-segments and ticks for stop/back, an insight line above that
  states the pattern ("flapping …") and a readout line below.
- **Charts are HTML bars or crisp SVG lines** — never rectangles in an SVG stretched with
  `preserveAspectRatio="none"` (they blur). Bars: flex columns with percentage heights, rounded tops, 3 px gaps.
- **Cards by default** — any list with a cards/table switch opens in cards; the table is the second choice. Card
  grids use `repeat(auto-fit, minmax(min(100%,380px),1fr))` so a few cards fill the row.
- **Ring gauge** — for one ratio against a limit (budget). Over 100 % draws a second lap.
- **Stat trio** — three small tiles inside a panel (value + "/ total"), each with a hover definition. Never more
  than three, never as the page's main element.
- **Side preview** — slides in from the right (520 px, full width on a phone) over a dim scrim. Header: pip, state,
  kind, close. Body for a problem: title + meta tags, hypothesis card (purple, "OpsX suggests; a person confirms"),
  recovering note, "How it unfolded" chain, "Checked and ruled out" (collapsible), possibly affected, next steps.
  Footer: one primary action (open the full page), then secondary actions.
- **Chips, tags, pills** — chip = count with a pip (summary); tag = small label inside a row; pill = live freshness.
- **Empty, loading, error, stale, not connected** — every panel has all five. Empty says why and what to do;
  loading keeps the panel's shape (skeleton); error names what failed and that it is not the customer's outage;
  stale shows the age and turns the freshness pill dashed; not connected links to Settings › Connections.

## 6a. The delivery line (signature)

`web/src/app/delivery-line.tsx`. A customer's delivery drawn as one line with stations: sources → collection →
Splunk → OpsX (Home "Where the data stops", Telemetry, and the customer's Data path). Each station carries its status
shape on the line; each hop says what OpsX knows about it:

| Hop | Look | Meaning |
|---|---|---|
| Observed working | solid teal | OpsX sees this hop work now |
| Suspected break | purple dashes, labelled | a hypothesis until a person confirms it |
| Not observable | grey dashes | OpsX has no direct check of this hop |
| Not connected | faint hairline | nothing to observe |

Below md the line turns vertical with the readings beside each station. `MiniLine` is the one-row version for lists.
The line appears only where a path is shown; it is never decoration.

## 6b. Hover, links and browser controls

- **Hover:** anything you can point at answers within 120 ms with a colour or surface change on the one easing curve
  (`--ease-out`); a press shrinks to 0.97. Nothing jumps; only an arrow may nudge 2 px. Old sections get the same
  through `.legacy` rules in `app/app.css`. On the delivery line, pointing at a station grows its stop and brings its
  reading forward.
- **Section links** (`MoreLink`): label in secondary text, the arrow in a small round chip that turns teal on hover.
  Never a bare teal link in a section header. Links inside sentences stay text links.
- **Browser controls:** checkboxes, radios, the caret, text selection and scrollbars take the palette (`accent-color`
  teal). A checkbox sits on its label's first line; a label that mixes text with code wraps the text in one span.
- **Rail:** the selected look turned on its side: the same tint, the line on the left edge. Folded, it shows the logo's X.

## 7. Interaction and motion
One motion system: `web/src/app/motion.ts` and the motion block of `app.css`. Motion explains a change; nothing
waits for it, and no page brings its own.

| Job | What moves | How long |
|---|---|---|
| Press, hover | colour or surface; a press shrinks to 0.97 | `--dur-1` 120 ms |
| Another page | the content arrives 8 px up; the shell keeps still, the page starts at its top | 220 ms |
| Another tab | the row you stay on keeps still, its highlight slides, the content arrives from that side (12 px) | 200 ms |
| A switch, filter or sidebar entry | the highlight slides; what it controls dips and returns | 200 ms, 160 ms |
| The same with the keyboard | nothing: the choice is there at once | 0 |
| A sheet or panel | travels on `--ease-drawer`; leaves faster than it came | 260 / 120 ms |
| A figure that changed | settles in. A refresh that changed nothing moves nothing | 260 ms |
| Charts | grow in once, again only when the period changes | `--dur-3` 420 ms |
| Progress | the bar slides to the measured value. No known total: a travelling stripe, never a made-up share | 600 ms |

- One easing curve (`--ease-out`), one for travelling panels. Only transform, opacity and colour move.
- Continuous motion only for a verified data flow, work that is running, the recovering ring and the freshness beat.
- Every chart has a readout line that answers the hover in words; tooltips are a backup, not the only way.
- Selecting changes the URL (`?open=`, `?customer=`) so Back, reload and shared links keep it.
- `prefers-reduced-motion`: nothing travels, page and tab changes keep a short fade, running work is a still band.

### Where you are: one selected look
Sidebar, tab rows, view rows, switches, time windows, filters and picked rows share it: one flat teal tint, a 2 px teal
line, the strongest text. No gradient, no glow. Tokens `--nav-active-line`, `--nav-active-bg`, `--nav-active-fg`.

| Class | For |
|---|---|
| `.ox-tab` in `.ox-tabs` | The page's primary row, on a hairline |
| `.ox-seg` in `.ox-segs` | Views inside it, switches, time windows |
| `.ox-chip` | A filter with a count |
| `.ox-pick` | The chosen row of a list that shows its details beside it; line on the left edge |
| `.ox-nav-item` | The sidebar; line on the left edge |

Tint and line are one layer behind the text (`::after`). `motion.ts` slides that layer from the old choice to the new one
on its own: give a button one of the classes and `aria-pressed`, `aria-selected`, `aria-checked` or `aria-current`, and put
the group in a `role`. The weight never changes, so a row keeps its width. A container must not clip the selected element.
Use `LinkTabs` and `FilterChips`; never style a selected state on a page.

### The logo
The name is the logo: "Ops" in the heading font at weight 600 and a drawn X, one stroke running through in teal, the other
passing behind it. "SOC Engineering" stands under it. No tile, no symbol beside it.

| Part | Where |
|---|---|
| `Brand`: name and line | Sidebar, sign-in, letterhead of every report |
| `BrandX`: the X alone | The folded sidebar |
| `public/favicon.svg`, `favicon.png` | The browser tab. The second stroke is slate, so it reads on light and dark tabs |

[`brand.tsx`](../../web/src/app/brand.tsx) draws it. Its size is its font size; its colours are the text colour and
`--logo-x`. Don't redraw, recolour or outline it.

### Paper
Documents have their own light design (`app/report/report.css`), whatever the theme: ink on white, the teal in the
letterhead only, states as shape + word, bar patterns that survive greyscale. See `docs/operations/reports.md`.

## 8. Data honesty in the UI

- Every number shows where it came from and how fresh it is (freshness pill, "read 5 m ago", source line).
- Unknown and "not read" are drawn, never hidden; a missing day is a dashed bar labelled "no entry".
- A cause is shown in purple with the word Hypothesis until a person confirms it.
- Recovering is never green-filled; it closes only with fresh evidence.
- Shared resources (a shared Splunk, the AWS account) are counted once and never as one customer's problem.
- Prototypes and demos carry a visible banner and say no action runs.

## 9. Accessibility

- Real buttons and links; icon-only buttons have `aria-label`.
- Text contrast 4.5:1 in both themes (labels included); status differs in shape and lightness, not hue alone.
- Keyboard: every row, segment, card header and chart lane is reachable; the side preview takes focus on open and
  returns it on close.
- Touch targets at least 40 px in the rail and top bar.

## 10. Where it lives in the code

| Part | File |
|---|---|
| Shell: icon rail (flyout per section), breadcrumb, scope switch (segments up to 4 customers, else a picker), freshness pills | `web/src/app/AppShell.tsx` |
| Navigation registry (sidebar, tab rows, breadcrumbs, search, redirects) and the breadcrumb | `web/src/app/nav.ts`, `web/src/app/crumbs.tsx` |
| Brief (every page's `PageHeader`), panels (every `Section`), strips, chips | `web/src/app/page.tsx` |
| Status shapes: `StatusPip`, `pipOf`; `StatusBadge` and `StatusDot` draw the shapes | `web/src/app/status.tsx` |
| Shared blocks: `Panel`, `Tag`, `ProblemRow`, `Posture`, `WORD`, `TEXT`, `areaWord` | `web/src/app/ds.tsx` |
| The logo | `web/src/app/brand.tsx`, `web/public/favicon.svg` |
| Primitives: `.ox-pip`, `.ox-link`, `.ox-beat`, `.ox-grow`, `.ox-rise`, `--color-hypothesis` | `web/src/app/app.css` |
| Old components inside V3 restyled to match (cards as panels, tiles as strips) | `web/src/console/ops.css` (legacy block) |
| Reference page | `web/src/app/pages/Home.tsx` |

## 11. Applying this to a page (checklist)

1. Write the page's one question and its brief sentence for each state (urgent, calm, unknown, not connected).
2. Pick the primary work panel (7) and the context panel (5). Choose each panel's shape from section 6.
3. Map every colour to a token; every status to a shape + word.
4. Wire scope, window and freshness from the top bar; selection to `?open=` and the side preview.
5. Add the five states to every panel.
6. Check: desktop, 1280, phone (375 px, no sideways scroll), light and dark, keyboard only, reduced motion.
7. Record the page in `docs/HISTORY.md` and update `docs/CODE_MAP.md`.
