# Frontend component reference

> Generated from the source by `node docs/tools/modules.mjs`. Don't edit by hand: change the comment in the file it describes.

Every source file of the web package. For structure, state and design read [the frontend guide](README.md); for addresses read [the route reference](route-reference.md).

## Contents

| Folder | What it holds | Files |
|---|---|---|
| [`(root)`](#root) | Entry point, API client, session, customer and time scope, and helpers shared by every page. | 12 |
| [`app`](#app) | The application shell, navigation registry, and the shared components of the design system. | 36 |
| [`app/aws`](#appaws) | Parts of the AWS workspace. | 11 |
| [`app/pages`](#apppages) | One file per page or workspace. | 45 |
| [`app/recovery`](#apprecovery) | Views of the Recovery & Portability workspace. | 5 |
| [`app/report`](#appreport) | The report system: reading a page into a document, paging, figures, export. | 7 |
| [`components/ui`](#componentsui) | Base components (shadcn/ui on Radix), limited to what is used. | 15 |
| [`console`](#console) | First-generation components still embedded by pages: charts, tables, cards. | 7 |
| [`hooks`](#hooks) |  | 1 |
| [`lib`](#lib) | Small libraries: class names, recovery-key generation. | 2 |
| [`pages`](#pages) | First-generation views that pages in `app/pages` embed (operations, change forms, workflow editor, AWS map). | 38 |
| [`topology`](#topology) | Diagram model, layout (ELK) and canvas. | 4 |

## (root)

Entry point, API client, session, customer and time scope, and helpers shared by every page.

### [Palette.tsx](../../web/src/Palette.tsx)

Global search (Ctrl+K or "/"): customers, Splunk servers, open issues, changes, watched sources and pages. Owner API: GET /api/search?q= ; with an empty box it lists customers worst first, so going through customers is one key away from anywhere.

*288 lines · no unit test of its own*

- `Palette({ pages, onClose, })`
- Types: `PageLink`

### [api.ts](../../web/src/api.ts)

The API client: one fetch wrapper with the CSRF header, errors as sentences, and the signed-in user's type.

*85 lines · no unit test of its own*

- `ApiError` (class)
- `api`
- `ROLE_LABEL`
- `when(value)`
- Types: `ChangeEvent`, `Role`, `Stage`, `Me`

### [auth.tsx](../../web/src/auth.tsx)

The signed-in user and the theme, for every page.

*84 lines · no unit test of its own*

- `AuthProvider({ children })`
- `useAuth()`
- `useTheme()`

### [facts.ts](../../web/src/facts.ts)

One check result, read for a SOC engineer: a short verdict, the numbers behind it, and one limit bar. Built from the check's stored numbers (`detail`), never by cutting up its explanation sentence, so every page says the same thing the same way. Pure — no I/O.

*449 lines · tests: [facts.test.ts](../../web/src/facts.test.ts)*

- `count(v)`
- `mib(v)`
- `duration(min)`: 45 min · 2 h 5 min · 3 d
- `firstSentence(s)`: The first sentence of an explanation, for results this file has no numbers for.
- `readResult(r)`
- `onDataPath(feature)`
- `siemVerdict(condition, notGreen)`: One Splunk server's health in a few words.
- Types: `Fact`, `Limit`, `Reading`, `ResultLike`

### [forecast.ts](../../web/src/forecast.ts)

Estimates from measured points only. Each returns null when the data can't support one: no guess is better than a wrong one. Always shown as an estimate, and only used to warn early.

*30 lines · tests: [facts.test.ts](../../web/src/facts.test.ts)*

- `daysToFloor(points, floor)`: Days until a falling value (free disk) reaches a floor, from a straight-line fit. Needs at least 3 days of points, a clear trend (R² of at least 0.7), and a value that is really falling.

### [kit.tsx](../../web/src/kit.tsx)

Shared building blocks for the OpsX look (design canvas "OpsX Platform"): sections, KPI cards, segmented tabs, charts and step lists. Charts are plain HTML/SVG: bounded, labelled, gaps for missing data.

*526 lines · no unit test of its own*

- `toneOf(condition)`
- `Section({ title, sub, actions, children, className = "", style, })`
- `KpiCard({ label, value, note, tone, to, })`
- `Segmented({ options, value, onChange, label, })`
- `StateBadge({ value, label, })`
- `Progress({ percent, tone = "info", })`
- `FactStrip({ facts, })`: The numbers behind a verdict, in one strip split by hairlines (never inside a sentence).
- `Verdict({ state, stateLabel, meta = [], title, facts = [], children,)`: The top of a page: its state, the answer in a few words, the numbers behind it and at most a few actions.
- `LimitBar({ value, limit, direction, scale, label, tone, compact, })`: A measured value against its limit: the fill is the value, the tick is the limit. Tone says which side of the limit it is on, so a volume above its minimum and a silence under its maximum are both calm.
- `Bars({ points: raw, lines = [], band, max, height = 200, unit, ax)`
- `Distribution({ parts, })`: Share of items per state as one stacked bar with a legend.
- `KeyValues({ rows })`
- Types: `Tone`, `BarPoint`

### [main.tsx](../../web/src/main.tsx)

A link opened before signing in (e.g. a change decision from an email) is reopened after sign-in. Only an in-app path is kept: it must start with one "/" (never "//" or a URL), so it can't lead off OpsX.

*260 lines · no unit test of its own*


### [meaning.ts](../../web/src/meaning.ts)

Meaning before raw information: what a Splunk health feature or an OpsX state means, in plain words. The raw Splunk name always stays visible next to it, so nothing is hidden.

*45 lines · no unit test of its own*

- `healthMeaningOf(text)`: The plain meaning of a Splunk health message, only when it names a feature OpsX knows. Otherwise null.
- `healthMeaning(feature)`
- `TERMS`

### [portfolio.tsx](../../web/src/portfolio.tsx)

Every customer's current standing (GET /api/portfolio), shared by the sidebar, the search box, the Customers page and the customer page's previous/next buttons. Refreshed every minute.

*116 lines · no unit test of its own*

- `PortfolioProvider({ children })`
- `usePortfolio()`
- `rankOf(r)`
- `openOf(r)`: A customer's open count for lists and pickers: problems when the server sends them, else alarms, labelled as alarms so an older server's number is never shown as a problem count.
- `worstFirst(a, b)`
- `typing(e)`: Typing in a field must never trigger a page shortcut.
- Types: `PortfolioRow`

### [scope-url.ts](../../web/src/scope-url.ts)

The customer and time window every page shares live in the address (P1, docs/frontend/navigation.md), so Back and Forward restore them, a reload keeps them and a copied link opens the same view. Pure: tested in scope-url.test.ts. ?customer=<id> one customer ?customer=all All customers (written out, so "absent" can mean "not set yet") ?hours=6|24|168 the time window A page address without them is filled in from the current choice (replacing that history entry, never adding one).

*60 lines · tests: [scope-url.test.ts](../../web/src/scope-url.test.ts)*

- `ALL`
- `WINDOW_HOURS`
- `customerOf(params)`: The customer a URL names: an id, null for All customers, undefined when the URL doesn't say.
- `customerParam(params)`: For pages that read ?customer= as "this customer, else fall back": an id or null.
- `hoursOf(params)`: The time window a URL names, or undefined when it names none (or an unsupported one).
- `withScope(search, customer, hours, uses)`: The search string with the customer and window set to these values (only the ones the page uses).
- `fillScope(search, customer, hours, uses)`: The search string that makes the address carry exactly what the page uses: fills a missing customer or window, and drops one the page doesn't use (a stale ?customer= on an AWS or resource page). Null when nothing changes.
- Types: `Uses`

### [scope.tsx](../../web/src/scope.tsx)

Customer scope for the whole app: "All customers" (summary of everyone) or one customer. Remembered per browser; pages filter their own rows with inScope().

*184 lines · no unit test of its own*

- `WINDOWS`
- `ScopeProvider({ children })`
- `useScope()`
- `ControlsProvider({ children })`
- `usePageControlsState()`
- `usePageControls(c)`
- `useInScope()`: Rows of the chosen customer; shared rows (no customer, e.g. a central Splunk) stay visible unless `own` is set, because a shared server's problem affects every customer.
- Types: `PageControls`

### [ui.tsx](../../web/src/ui.tsx)

Small shared parts: page head, empty state, error note, and useLoad, which every page reads its data with.

*145 lines · no unit test of its own*

- `PageHead({ title, sub, actions, })`
- `Empty({ icon, title, children, action, })`
- `Badge({ value })`
- `ErrorNote({ error })`
- `useLoad(load, deps)`: Loads data with loading / error / empty states handled the same way everywhere.
- `Loading()`


## app

The application shell, navigation registry, and the shared components of the design system.

### [AppShell.tsx](../../web/src/app/AppShell.tsx)

OpsX V3 application shell: one sidebar with the ten sections (nav.ts), one header with the breadcrumb and the controls every page shares (customer, time window, evidence freshness, Splunk reachability, search), and the content area.

*609 lines · no unit test of its own*

- `AppShell({ children })`
- Types: `CameFrom`

### [add-connection.tsx](../../web/src/app/add-connection.tsx)

The one way to connect anything (ADR-0021). Admins only; the customer chosen at the top goes with it.

*32 lines · no unit test of its own*

- `AddConnection({ size = "sm", variant = "default", short, className })`

### [brand.tsx](../../web/src/app/brand.tsx)

The OpsX logo: the name itself. "Ops" in the heading font and an X drawn at the same cap height: one stroke runs through in teal, the other passes behind it. The X alone is the favicon (public/favicon.svg) and the folded sidebar. Colours come from the surroundings: the text colour, and --logo-x (teal unless a page sets it).

*33 lines · no unit test of its own*

- `BrandX({ className })`: The X. Its height is the capital letters' height of the text it stands in, so it sits on the same line.
- `Wordmark({ className })`
- `Brand({ className })`: The logo as it stands at the top of the sidebar, the sign-in page and a report.

### [charts.tsx](../../web/src/app/charts.tsx)

Charts as plain SVG: bands, lines and bars with gaps for missing data, tooltips and arrow-key reading.

*325 lines · no unit test of its own*

- `ChartTip({ at, children })`: A chart tooltip anchored above a horizontal position (0–100%). Kept inside the chart's edges.
- `useSlots(count)`: Hover and arrow-key navigation over `count` evenly spaced slots. Returns the active slot and the handlers.
- `BandBars({ points, band, label, height = 150, axis, lines = [], })`: Bars over time with an optional "normal" band. `value: null` is a gap with a hatched stub.
- `LineChart({ series, limits = [], label, unit, height = 170, marker, })`: Lines over time with optional limit lines. Gaps where a point is null.
- `Runway({ used, estimate, allowance, licence, format, legend = true,)`: Today's use against the allowance (and the Splunk licence when known): used, estimate to midnight, limits.
- `Legend({ items })`

### [cloud.tsx](../../web/src/app/cloud.tsx)

Infrastructure › Cloud: the provider and account selectors (ADR-0020). They work like the customer selector: the choice is in the address (?account=) and remembered in this browser, so it follows you from tab to tab.

*69 lines · no unit test of its own*

- `pickAccount(list, asked, last)`: The chosen account: from the address, else the remembered one, else the first. Unknown ids are ignored.
- `useCloudAccount(list)`
- `CloudBar()`: Provider and account selectors, above the cloud page's own tabs.

### [conf-text.ts](../../web/src/app/conf-text.ts)

Splunk Configuration Explorer (ADR-0014), the pure part of the viewer: reading .conf text into tokens, stanzas and an outline, naming where a file sits, a line diff for comparing two files, and small formatters. No I/O.

*282 lines · tests: [conf-text.test.ts](../../web/src/app/conf-text.test.ts)*

- `confTokens(line)`: One .conf line as coloured tokens (comments, [stanza], key = value; hidden secrets marked).
- `logTokens(line)`: One log line: its timestamp and severity word marked.
- `fileKind(path)`: How to colour a file, by its path (paths are relative to SPLUNK_HOME or to "/").
- `scriptTokens(line)`: Scripts, YAML, .env and space-separated config (sshd_config): comments, and the key at the start of a line.
- `outline(text)`: Stanza headers with their line numbers; settings before the first stanza show as "(global)".
- `stanzaAt(items, line)`: The stanza a line belongs to (null before any stanza).
- `settingsOf(text, stanza)`: Settings of one stanza in this file, in order (later lines win within a file, as in Splunk).
- `placeOf(path)`: Where a file sits (system/local, an app's default or local, a user's folder) and its .conf name.
- `counterpart(path)`: The usual counterpart of a file: an app's default ↔ local, or system default ↔ local (it may not exist).
- `keyAtLine(text, line)`: The setting on a line ("key = value"), or null for comments, stanzas and other lines.
- `logFilterFor(conf, fileName)`: Which splunkd.log lines relate to a .conf file: its components, or lines naming the file itself.
- `diffLines(a, b, maxD)`: Line diff (Myers). a/b line numbers are 1-based. Returns null when the files differ too much to show (more than maxD changed lines) or are too large; the caller then says so instead of a partial diff.
- `sideBySide(ops)`: Side-by-side rows: unchanged lines on both sides, a removed run next to the added run that replaced it.
- `diffCounts(ops)`
- `findLines(lines, q, limit)`: Line indexes (0-based) whose text contains q, case-insensitive.
- `sizeText(n)`
- `modeText(octal)`: "644" → "rw-r--r--".
- Types: `TokenKind`, `Token`, `FileKind`, `OutlineItem`, `Place`, `DiffOp`, `SideRow`

### [config-hints.ts](../../web/src/app/config-hints.ts)

Where to look in a Splunk's configuration for a problem. Pure. These are places that can explain a problem of this kind, never a claim that a file caused it: the investigation decides from evidence. Issue kinds and subjects are the baseline kinds (server/src/assurance/baseline.ts): an index name, "index/value" for a host or sourcetype (or "index/host|sourcetype" for a log type), a forwarder host, or "app/name" for a search.

*104 lines · tests: [config-hints.test.ts](../../web/src/app/config-hints.test.ts)*

- `configHints(kind, subject)`
- `hintLink(splunkId, h, situationId)`: Link targets in the Configuration Explorer (Effective runs btool straight away with run=1).
- Types: `ConfigHint`

### [crumbs.tsx](../../web/src/app/crumbs.tsx)

Breadcrumbs for every page, from the navigation registry: section › item › view, plus the object's own name on an object page (an alarm, a customer, a resource). An object page names itself with useCrumb(name); everything else is derived from the address, so a page can't show a trail that disagrees with the sidebar. Links keep the customer and time window (the scope provider adds them to any address without them).

*73 lines · no unit test of its own*

- `CrumbProvider({ children })`
- `useCrumb(label)`: An object page's name in the breadcrumb (null while it loads), or a trail of crumbs under the item (a server inside a customer is "Aster Finance › Environment › aster-splunk-01"). `false`: this component sets nothing, because a page inside it names the trail.
- `Crumbs()`

### [customer-name.tsx](../../web/src/app/customer-name.tsx)

A customer named on a fleet summary: opens that customer's own workspace at the section the summary is about (`section`, e.g. "telemetry?mode=blindspots"), the same page as from the customer, with "Back to …" the summary. Inside a customer's workspace the name is plain text: you are already there. No id means no owner: never a link.

*22 lines · no unit test of its own*

- `CustomerName({ id, name, section, none = "Shared", className })`

### [customer-route.tsx](../../web/src/app/customer-route.tsx)

Owner decision (30 Nov): the customer chosen in the header is a filter, not a move. A shared page (Problems, Telemetry, Splunk, Servers, Changes, Map…) stays where it was opened and shows only that customer's rows (and the shared ones it relies on); nothing redirects into the customer workspace. The workspace (/customers/:id/…) is opened on purpose, from the Customers list or a customer link. Kept as a wrapper so the routes that are about customers stay marked in main.tsx, and the section they match in the workspace stays documented next to them.

*27 lines · no unit test of its own*

- `ForCustomer({ children })`
- `CustomerOnly({ section, mode, overview })`: global pages are overviews; a view that only makes sense for one customer (its matrix, history, delivery check, ingestion detail) lives in the customer workspace. Its old shared address opens the chosen customer's view, or the overview to choose one from.

### [delivery-line.tsx](../../web/src/app/delivery-line.tsx)

The OpsX signature: a customer's delivery drawn as one line with stations (sources → collection → Splunk → OpsX). Each station carries its status shape on the line; each segment says what OpsX knows about the hop between two stations: - ok: verified working, teal, with data moving along it; - degraded: verified but late or partial, amber, moving slower; - suspect: where OpsX thinks the break is, purple dashes (a hypothesis until a person confirms it); - down: verified not answering (disconnected), red dots, still; - unknown: a hop OpsX can't observe, grey dashes, still; - none: not connected, a faint line. Only recorded or observed facts are drawn; nothing on the line is decoration.

*180 lines · no unit test of its own*

- `HOP_MEANING`
- `HopLegend({ show = ["ok", "degraded", "suspect", "down", "unknown"] })`: One key for every diagram that draws hops, so the states read the same everywhere.
- `DeliveryLine({ stations, hops, label })`: The full line: stations with their readings under them (horizontal from md, vertical below).
- Types: `Hop`, `Station`

### [disconnect.tsx](../../web/src/app/disconnect.tsx)

Disconnect environment (ADR-0022). One action for one connection: the list first, then the password. Owner API: /api/enrollments/:id/disconnect. Removes OpsX's own records only.

*124 lines · no unit test of its own*

- `DisconnectButton({ path, onDone })`: `path`: the owner API of what is disconnected, e.g. /enrollments/<id> or /environments/servers/<id>.

### [ds.tsx](../../web/src/app/ds.tsx)

Shared building blocks of the OpsX design language (docs/frontend/design-language.md), first built for Home and used on every page that shows the same kind of thing: panels, tags, a ranked problem row, a customer posture card.

*138 lines · no unit test of its own*

- `WORD`
- `TEXT`
- `plural(n, w)`
- `areaWord(p)`
- `Panel({ title, sub, right, className, delay = 0, children })`
- `Tag({ children, className })`
- `ProblemRow({ p, selected, onOpen })`: One open problem in a ranked list: status spine, title, customer, area, state, probable cause, age, impact.
- `fmtDay(d)`
- `Posture({ c, env, problems, selected, onPick, pickLabel })`
- Types: `PostureEnv`

### [explain-text.ts](../../web/src/app/explain-text.ts)

The shortening rule behind <Explain> (explain.tsx), kept apart so it can be tested without React.

*12 lines · tests: [explain-text.test.ts](../../web/src/app/explain-text.test.ts)*

- `firstLine(text, max)`: The first sentence of a long text, or null when the text is already short.

### [explain.tsx](../../web/src/app/explain.tsx)

Less text on every page. An explanation shows its first sentence only; the rest is one ⓘ away: on hover as a tip, on click (or tap) in place. Nothing is deleted, so every rule a page explains is still there for whoever needs it.

*47 lines · no unit test of its own*

- `Explain({ children, className })`: A text that stays one short line; long ones fold behind ⓘ. Non-string content passes through untouched.

### [export.ts](../../web/src/app/export.ts)

Shared exports: every export carries what it was taken from (customer scope, filters, when, and what each state means), so a file or a printout still reads correctly when it leaves OpsX.

*49 lines · tests: [export.test.ts](../../web/src/app/export.test.ts)*

- `cell(v)`
- `fileName(title, ext)`
- `save(blob, name)`
- `downloadCsv(meta, head, rows)`: CSV with a short header block (# lines) saying what, for whom, filtered how, and when.
- `downloadCanvas(canvas, meta)`: Save a canvas the caller drew as PNG.
- Types: `ExportMeta`

### [ingestion-status.ts](../../web/src/app/ingestion-status.ts)

One customer's ingestion today, in one word, for the summary across customers. Pure; ingestion-status.test.ts. No reading today, or only an old one, is unknown: never "within allowance". Already over stays over: that happened.

*19 lines · tests: [ingestion-status.test.ts](../../web/src/app/ingestion-status.test.ts)*

- `ingestionStatus(r)`
- Types: `IngestionKey`, `IngestionStatus`

### [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx)

The parts of an investigation (alarm and situation pages) drawn in the V3 language. The words for what is and isn't proven are fixed: a match, a lined-up time or a shared server supports a hypothesis and never confirms one.

*542 lines · no unit test of its own*

- `SeenBeforeV3({ data, framed })`
- `CauseFormV3({ situationId, causes, current, onSaved, })`
- `CauseMapV3({ m })`
- `ObservedV3({ d })`
- `EvidenceLanesV3({ issueId })`
- `BeforeAfterV3({ issueId, needed })`

### [logtype-words.ts](../../web/src/app/logtype-words.ts)

Plain words for log types and their rhythm, for people who don't read sourcetype names. Presentation only: nothing here decides a status. An unknown sourcetype keeps its own name.

*56 lines · tests: [logtype-words.test.ts](../../web/src/app/logtype-words.test.ts)*

- `categoryOf(sourcetype)`
- `RHYTHM`: The rhythm classes discovery learns (server baseline.ts classifyPair), in the user's words.
- `everyText(seconds)`

### [matrix.tsx](../../web/src/app/matrix.tsx)

One matrix for every "rows × columns of states" view: the telemetry host × log type matrix, AWS coverage by Region × collector. Readable on purpose: - column names are angled 55°, full name on hover, never written vertically; - the header row and the first column stay in view while you scroll, inside a bounded box; - a row is one line of name plus one line of context, at a fixed height; long names truncate with the full name on hover and in the inspector; - each state has a mark and a colour, and "not applicable" is a faint dot, never an empty hole that reads as missing; - groups (by operating system, by state…) get a header row each; - full screen for large matrices (Escape closes it).

*301 lines · no unit test of its own*

- `StateMatrix({ rows, cols, cellAt, states, rowHead, sel, onCell, onCol, o)`
- `MatrixLegend({ states, order, notApplicable = "Doesn't apply", extra })`: The legend under a matrix: every state with its mark, plus "doesn't apply". Hover a state for what it means.
- `drawMatrix({ title, meta, rows, cols, cellAt, colors, words, })`: A PNG of a matrix, drawn on a canvas (no screenshot library): title, meta, angled column names, squares, legend.
- Types: `MatrixState`, `MatrixRow`, `MatrixCol`

### [motion.ts](../../web/src/app/motion.ts)

The motion system. One curve, three durations (app.css --dur-*), and four jobs: - the page: useRouteMotion: the shell and any tab row you stay on keep still; the content under them arrives, from the side you moved to when you switch tabs. - "you are here": useIndicators / slideFrom: the highlight slides from the old choice to the new one. - a new number: useLive: a figure that changed settles in; a refresh that changed nothing moves nothing. - the rest is CSS (app.css): press, hover, panels, sheets, notes, progress. Script-driven motion uses the Web Animations API: it runs off the main thread, can be interrupted, and the page's security policy allows it. Nothing waits for an animation.

*171 lines · no unit test of its own*

- `reducedMotion()`
- `rememberRow(nav, label)`: A tab row of links. Each page draws its own copy of the row, so the last position is remembered by its label.
- `useIndicators()`: Choices that stay on the page (segmented switches, filters, the sidebar): slide the highlight, and let what they control answer.
- `arriving(root, kept, still)`: A tab row that was already there, and the content that follows it: rows keep still, the rest arrives.
- `useRouteMotion(key)`: Page and tab changes. Runs before the first paint of the new page, so it never flashes at full strength first.
- `useLive()`: For the element that shows a live figure: when its text changes while it is on the screen, it settles in.

### [nav.ts](../../web/src/app/nav.ts)

OpsX V3 navigation registry: the single source for the sidebar, every page's one tab row, breadcrumbs, search and redirects of old addresses. The route and capability map that explains each choice is docs/frontend/navigation.md; the tests in nav.test.ts keep the two honest. Rules: - Sidebar = primary destinations (sections → items). A section with one item is a direct link. - Tabs = `views` of the item you are on: distinct views of the same thing, never a copy of sidebar entries. `viewStyle: "filter"` draws them as a filter (same list, different status), not as tabs. - Objects (an alarm, a customer, a resource) live under the item that lists them.

*497 lines · tests: [header-controls.test.ts](../../web/src/app/header-controls.test.ts), [nav.test.ts](../../web/src/app/nav.test.ts)*

- `WORKSPACES`: IA restructure S1 (docs/frontend/navigation.md): 8 working sections plus Settings at the bottom of the rail. Customer-specific work opens in the customer workspace (/customers/:id/<section>), server work in the server workspace (/servers/:id/<section>).
- `REDIRECTS`: Old addresses → their one home. main.tsx renders these; nav.test.ts checks that every target has a home and that no redirect leads to another redirect. Query strings in a target are kept.
- `SEARCH_EXTRA`: Pages that search (Ctrl K) finds besides the sidebar items: every view of every item is added automatically (searchPages); these are actions.
- `searchPages(role)`: Every destination search offers: sidebar items, each item's views, then SEARCH_EXTRA. Allowed for `role` only.
- `locate(path)`: The workspace and item that own a path (longest prefix wins), or null for an unknown path.
- `viewAt(path)`: The view of the current item that a path shows (exact match), or null on an object page or an item without views.
- `crumbsFor(path, trail)`: Where a path sits: section › item › view, then the object's own name when the page set one. The last crumb has no link (it is the current page). A section with one item doesn't repeat its name (Customers › Customers).
- `allowed(i, role)`
- `workspaceCustomer(path)`: The customer a customer-workspace address is about (/customers/<id>/…), else null.
- `headerControls(path)`: Which shared header controls apply at this address. `customer`: the header's customer filter narrows this page. `time`: the page reads the shared time window. Both are false where they would change nothing.
- Types: `Counter`, `Role`, `NavView`, `NavItem`, `Workspace`, `Crumb`

### [owner.tsx](../../web/src/app/owner.tsx)

Who an environment belongs to (ADR-0023): an existing customer, a new one, or shared. The same form while connecting (/api/enrollments/:id/owner) and later in Connections › Manage (/api/environments/servers/:id/owner).

*74 lines · no unit test of its own*

- `OwnerForm({ path, current, askControl, submit, onDone, onCancel })`

### [page.tsx](../../web/src/app/page.tsx)

V3 page building blocks. Every rebuilt page uses these, so pages look and behave alike: one header that answers the page's question, sections as cards, figures with a unit and a source, and the four non-happy states (loading, empty, error, denied) always handled. A missing value is a dash with a reason, never 0.

*639 lines · no unit test of its own*

- `V3Page({ children, className })`
- `InWorkspace`: Set by a workspace (a customer) around the pages it hosts as its sections. Their headers then draw as a compact section heading under the workspace's own header, instead of a second page-wide band.
- `PageHeader({ title, sub, tone, actions, below, identity, })`: The page header is quiet (UX plan P2): the answer as the title with its status, one line under it, actions on the right. The eyebrow is no longer drawn.
- `MoreLink({ to, children, state })`: A section's way to its full view (a plain teal link read as loose text). A quiet button: the label in secondary text, the arrow in a small round chip.
- `Section({ title, description, action, children, className, flush, sc)`
- `Kpi({ label, value, unit, tone, state, note, to, title, children)`: One figure: label, value with unit, a state, and one line saying where it comes from or what it means.
- `KpiStrip({ children, className })`: A row of Kpi figures drawn as one strip (hairline rules, no card per figure), the same look as StatStrip. Pages that build each figure with Kpi (state slots, children, links) wrap them in this instead of a grid of cards.
- `StatStrip({ items, className, })`: Several figures in one quiet strip instead of a grid of big identical cards: label, value, one short note each, separated by thin rules. Wraps to two columns on a narrow screen. A figure with `to` is a link.
- `FilterChips({ label, value, onChange, options, })`: A filter as one row of chips with counts (was a grid of big clickable figure cards). "" is "all".
- `ZeroOr({ values, summary, children })`: A row of figures that are all zero says so in one line instead of four big zeros (UX plan P2). Only real zeros collapse: a missing or unknown value (null) keeps the full row, because unknown is not nothing.
- `Meter({ percent, tone, label })`: A percentage bar. `null` shows an empty track and the caller says why in words.
- `SegmentBar({ parts, label })`: Parts of a whole as one stacked bar, with a legend.
- `ViewTabs()`: The page's one tab row, from the navigation registry (nav.ts): the views of the item you are on. Pages never keep their own list, so a tab can't repeat a sidebar entry or drift from it.
- `LinkTabs({ tabs, label, variant = "tabs" })`: Tabs that are links (the tab lives in the URL, so it can be shared and survives a reload).
- `HealthStrip({ days, label })`: Share of healthy checks per day: green 100%, amber some failed, red under 90%, hatched no checks.
- `Initials({ name, className })`
- `LoadingBlock({ rows = 3 })`
- `EmptyNote({ title, children, action })`
- `ErrorBlock({ error, what })`: A failed read, said plainly. 403 is "not allowed", not "broken".
- `DayBars({ days, limit, today, height = 160, format, })`: Daily bars against a limit line; the last bar can carry an estimate to the end of the day. Null days are hatched.

### [panel.tsx](../../web/src/app/panel.tsx)

A side panel that keeps the page behind it usable (a list, a map): select something, read its detail, select the next, without losing your place. Non-modal, because a modal sheet locks scrolling with an inline <style> that the CSP (style-src 'self') blocks. Its width is resizable by dragging the left edge or with the arrow keys on it, and remembered per browser (a convenience; it works without storage). Full width on a phone.

*133 lines · no unit test of its own*

- `SidePanel({ open, onClose, title, description, report, children, })`
- `PanelBlock({ title, children, action })`: A labelled block inside a side panel.

### [problems-context.tsx](../../web/src/app/problems-context.tsx)

The open-problem list every screen counts from (rules in problems.ts). Read once for the whole app from GET /api/situations and /api/issues, every minute and on the header's refresh, so the sidebar badge, the header picker, the customer cards, the Command Center and Investigations always show the same numbers at the same time.

*96 lines · no unit test of its own*

- `ProblemsProvider({ children })`
- `useProblems()`
- Types: `SituationsData`

### [problems.ts](../../web/src/app/problems.ts)

One definition of "open problem" for every screen (P0 of docs/frontend/navigation.md). Pure: no React, no fetch, so the rules are unit-tested (problems.test.ts) and the sidebar, the header picker, the customer cards, the Command Center and Investigations all count the same thing. - A problem is one situation (related alarms grouped under one probable cause) or one open alarm that no situation holds yet. Alarms are not problems: one problem can carry several alarms. - Open = not verified recovered: Active, or Recovering (healthy checks adding up, not verified yet). Acknowledged is not recovered. - Scope is always explicit.

*226 lines · tests: [problems.test.ts](../../web/src/app/problems.test.ts)*

- `PROBLEM_DEFINITION`
- `areaOf(k)`
- `buildProblems(sit, iss, levelLabel)`: Situations plus the alarms no situation holds, as problems. Same rows as the Open alarms page.
- `isOpen(p)`
- `splitOpen(rows, scope)`: Open problems in scope, split into the customer's own, shared, and AWS alarms. scope null = All customers.
- `openCount(rows)`: The number the sidebar badge shows: every open problem, all customers and shared, AWS alarms excluded.
- `openByCustomer(rows)`: Open problems per customer (own only), for the header picker, the sidebar and the customer cards.
- `awsSplit(queue)`: Root-cause conditions only; hygiene rules are configuration findings, listed on AWS Security.
- `awsOwnership(scope, customerId)`: Whose AWS problems these are. "customer" only when the account belongs to exactly the chosen customer; an account attributed to several customers (or none) is "shared" and its conditions are never one customer's problems.
- `telemetryHeadline(c)`: The Telemetry Sources headline. It must agree with the customer's Telemetry state, which is the worst of every telemetry check: silence (index, host, log type), expected log types, volume, data quality and forwarders.
- `problems(n)`: "1 problem" / "3 problems".
- Types: `Alarm`, `ProblemState`, `Problem`, `Split`, `AwsItem`, `AwsScopeInfo`

### [report-docs.tsx](../../web/src/app/report-docs.tsx)

Report documents in the V3 language: a printable page with its figures first, then its sections, then where the numbers come from. Report APIs: /api/reports/service, /gaps, /operations. A period without evidence is "not verified", never delivered.

*346 lines · no unit test of its own*

- `ReportDoc({ kicker, title, sub, csv, children, footer, facts })`
- `ServiceDocV3({ customer })`
- `GapDocV3({ customer, period })`
- `OperationsDocV3({ customer, period })`

### [resource-links.ts](../../web/src/app/resource-links.ts)

the one address of a server or a Splunk. A customer's own lives inside that customer's workspace; a shared, internal or unassigned one has its own page. Links use these so they land without a redirect; the old /servers/:id and /splunk/:id addresses forward the same way (ServerWorkspacePage, EnvironmentPage).

*11 lines · no unit test of its own*

- `splunkHref(id, customerId)`
- `serverHref(id, customerId)`
- `FROM_SPLUNK_LIST`: "Back to …" for a link from a fleet summary (Customers' tab row) into one customer's resource.
- `FROM_SERVER_LIST`

### [response-times.tsx](../../web/src/app/response-times.tsx)

How fast problems are detected, taken and fixed this month, and how much visibility was lost (GET /api/kpis). Kept on the Situations page when the separate KPIs page was removed: it is operational, not compliance. OpsX's own records only; a month without data shows "—", never zero.

*39 lines · no unit test of its own*

- `ResponseTimes()`

### [send-to-manager.tsx](../../web/src/app/send-to-manager.tsx)

"Send to manager": from wherever the engineer works, send a change to a SOC lead or admin, either done (with its recorded result) or proposed (before doing it, with the evidence OpsX collects). One host sheet is mounted by the shell; every button, the "change recorded" note after any change and the header's button open it through one event, so each page needs one line, not its own form. Sending informs; it never approves or runs anything (POST /api/change-history/share).

*327 lines · no unit test of its own*

- `sendToManager(t)`
- `canSend(role)`
- `SendToManagerButton({ target, label = "Send to manager", size = "sm", variant = )`: The one button pages place next to an action (a restart, a schedule, a setting).
- `RESULT_TONE`
- `human(a)`
- `SendToManagerHost()`: Mounted once by the shell: the sheet, and the short note after every recorded change.
- `Values({ label, value })`
- `EvidenceView({ e, compact })`
- `PageSendToManager()`: The header's button: propose a change from the page you are on, with that page and customer as context.
- Types: `ShareTarget`

### [status.tsx](../../web/src/app/status.tsx)

One status vocabulary and one status look for every V3 page: an icon and a word, never colour alone. Words come from STATE_WORD (console/ui.tsx), shared by every page, so two pages never disagree.

*89 lines · no unit test of its own*

- `toneOf(condition)`
- `toneText(t)`
- `pipOf(condition, recovering)`
- `StatusPip({ state, className })`
- `StatusIcon({ tone, className })`
- `StatusBadge({ condition, tone, label, className, })`: A state as a small pill: icon + word. `label` overrides the word (e.g. "Integration unavailable").
- `ago(iso, now)`: Age of an ISO time in words, from now: "now", "4 min", "3 h", "2 d".
- `agoText(iso, now)`: For sentences: "just now", "5 min ago", "3 h ago" (ago() + " ago" read "now ago"). Null when there is no time.
- Types: `Tone`, `PipState`

### [table-logic.ts](../../web/src/app/table-logic.ts)

Sorting and paging for long V3 lists. Pure, so the rules are tested (table-logic.test.ts): missing values always sort last (a dash is not a zero), ties keep their original order, and the page is clamped when a filter shrinks the list.

*50 lines · tests: [table-logic.test.ts](../../web/src/app/table-logic.test.ts)*

- `sortRows(rows, sort, value)`
- `nextSort(current, key, first)`: Next sort when a column header is clicked: first click uses the column's natural direction, second flips it.
- `pageOf(rows, page, size)`
- Types: `SortDir`, `SortState`, `SortValue`, `Page`

### [table.tsx](../../web/src/app/table.tsx)

Shared table behaviour for long V3 lists: sortable headers (real buttons with aria-sort), paging with a clear "1–50 of 312", and a copy button for IDs. Rules live in table-logic.ts.

*118 lines · no unit test of its own*

- `useTable(rows, value, { size = 50, initial = null, resetOn = [] })`
- `SortHead({ table, k, first = "asc", className, children })`: A column header that sorts. `first` is the direction of the first click (times: newest first = "desc").
- `Pager({ table, noun = "rows", className })`: "1–50 of 312" with previous / next. Hidden when everything fits on one page.
- `CopyId({ value, label = "ID", className })`: An ID with a copy button: the value stays selectable text; the button says when it was copied.
- `localZone()`: The browser's time zone, for "Times in …" notes under lists.

### [topology-panel.tsx](../../web/src/app/topology-panel.tsx)

The selected topology resource (V3): what OpsX knows about it, its checks, open alarms and relationships, and the audited edits (engineers and up). Same rules as topology/NodePanel.tsx. A recorded component has no evidence of health, so it never gets a health word.

*332 lines · no unit test of its own*

- `MapLegend()`
- `NodeFormV3({ node, customerId, vocabulary, onDone, onCancel, })`: Add or edit a recorded component. The same fields in both places.
- `NodePanelV3({ node, graph, vocabulary, customerId, onSelect, onChanged, )`: Everything OpsX knows about one resource. The one evidence panel, whichever view selected it.

### [workspace.tsx](../../web/src/app/workspace.tsx)

The workspace kit: one set of parts for the AWS, Recovery and resource workspaces, so they read the same. A Box is a compact panel with an icon in its category's colour, a status, its actions in the header and its content always visible; deep or advanced content opens in a Drawer beside the page instead of a new page or a stack of folds. Colour means something: the category of a thing (network, compute, storage…) or a state, never decoration.

*185 lines · no unit test of its own*

- `Glyph({ icon: I, accent = "neutral", size = "md", className })`: A category icon on a tinted tile.
- `Pill({ tone, children, className, title })`: A state as a dot and a word.
- `Box({ icon, accent = "neutral", title, sub, status, action, chil)`: A compact panel: icon, title, one line under it, a status, header actions, then its content.
- `Facts({ items, cols = 2, className })`: Label-value pairs in a grid: short, scannable, the full value on hover.
- `CapacityBar({ label, total, used, format, warnAt = 80, badAt = 90, note )`: Capacity: what is allocated and what is used, when used is measured. `used` null draws the allocation alone (hatched) and says it isn't measured: allocated capacity is never shown as used.
- `TwoStacks({ left, right, wide = "left", className })`: Two independent columns: each stacks its own boxes, so a short box never stretches to match a long one.
- `Drawer({ open, onOpenChange, title, description, children, size = ")`: Deep or advanced content beside the page: AWS evidence, full lists, settings. The page stays where it was.
- `PartsBar({ parts, className })`: A thin bar split into parts (done, problems, off…), with the numbers beside it.
- Types: `Accent`


## app/aws

Parts of the AWS workspace.

### [account-coverage.ts](../../web/src/app/aws/account-coverage.ts)

What OpsX can and can't read in one AWS account, per service (collector) and per Region. Pure: the coverage rows the server recorded (state + AWS's own error, classified server-side in aws/denial.ts) become one plain cause per read. Only a missing IAM allow is something the OpsX IAM policy fixes; an organisation SCP, a support plan, a service not enabled or a Region where it doesn't exist never ask for IAM changes.

*118 lines · tests: [account-coverage.test.ts](../../web/src/app/aws/account-coverage.test.ts)*

- `KIND`
- `KIND_ORDER`: Worst first: what someone has to act on, then what only informs.
- `kindOf(r, off)`
- `worst(kinds)`
- `services(collectors, rows, regions, global, off)`: One entry per collector: its worst cause over the Regions it reads, and each Region's own cause.
- `tally(list)`: Totals for the summary line.
- Types: `Kind`, `Row`, `Service`

### [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx)

AWS account workspace: one page of compact boxes, each answering one question, with its actions beside it. Identity and connection health; what OpsX can't read and who fixes it (IAM, organisation SCP, support plan, not enabled, not in the Region, off in OpsX, temporary); coverage by service category and Region; Regions; collectors; ownership; management. Full lists, settings and AWS's raw answers open in a drawer beside the page (?panel=), so nothing is buried in a long page and no new page is needed. API: /api/aws/accounts/:id/{coverage, scope,doctor,refresh,policy}, /api/aws/collectors, /api/aws/operations/*.

*778 lines · no unit test of its own*

- `CATEGORY_LOOK`
- `AccountWorkspace({ a, list, reload })`

### [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx)

AWS › Accounts › Administration, redrawn (less text). Same APIs as pages/AwsAccountsExtra.tsx: /api/aws/tag-rules (+ /preview), /api/aws/tags, /api/customers, /api/aws/inventory. Rules never change anything in AWS; an admin previews what a rule matches before approving it.

*170 lines · no unit test of its own*

- `TagRulesV3({ accounts, className })`: "Resources tagged key = value belong to customer, in account": the rule reads as what it does.
- `OrgAccountsV3({ registered, className })`: Accounts in the AWS organisation, and whether OpsX reads each one. Suggestions only.

### [cost-parts.tsx](../../web/src/app/aws/cost-parts.tsx)

AWS cost parts in the V3 language: where the money goes, increases with their evidence, how the figures reconcile, and the read-only billing policy. Data: GET /api/aws/billing/:id/cost. Every amount is AWS's own number or an OpsX sum of AWS numbers, labelled; nothing is estimated here.

*313 lines · no unit test of its own*

- `BreakdownV3({ c })`
- `IncreasesV3({ c })`
- `ReconcileV3({ c })`
- `PolicyCardV3()`

### [enable-management.tsx](../../web/src/app/aws/enable-management.tsx)

Cloud › Accounts › Enable management: from read-only to approved changes. One command for AWS CloudShell makes the roles; this page then looks for them by itself until they answer. Nothing is pasted back and reading never stops.

*136 lines · no unit test of its own*

- `EnableManagement({ id, onDone })`

### [findings.tsx](../../web/src/app/aws/findings.tsx)

Security findings grouped: one row per kind of risk at one severity, listing every resource it affects, instead of one large card per resource. The row says what is wrong in plain words, how sure OpsX is and what can be done; why, the response and the AWS evidence open in place. Used by AWS › Security and Resource 360°.

*172 lines · no unit test of its own*

- `groupFindings(list)`
- `FindingGroups({ groups, all, empty })`
- Types: `IndicatorLike`, `Group`

### [instance-power.tsx](../../web/src/app/aws/instance-power.tsx)

Start, stop and reboot beside an EC2 instance's name and state. The buttons follow the state AWS reports now (read when the page opens, again after every operation and while the instance is changing), the person's role, the policy and the account's change connection. Each one opens the same preview, approval and read-back as every other operation.

*97 lines · no unit test of its own*

- `usePower(x, reload)`: The instance's state now and what may be done with it. Null for other resources and for people who only read.
- `PowerActions({ p })`
- Types: `Power`

### [kit.tsx](../../web/src/app/aws/kit.tsx)

The AWS workspace kit: one set of parts every AWS page uses, so the pages look and read the same. A page shows a visual answer first (tile, bar, ring), then details on demand (Disclose, HowTo). Colours come from the theme tokens (dark and light). A missing value is drawn as a gap or "—", never as zero.

*328 lines · no unit test of its own*

- `Tile({ label, value, tone, foot, children, to, className, })`: A figure with a visual: label, big value, one short foot line, and an optional chart slot.
- `TileRow({ children })`: Tiles in a responsive row: 2 columns on a phone and at half screen, 4 on a wide screen.
- `Panel({ title, note, action, children, className, id })`: A panel: title, optional one-line note and action, content. The one container every AWS page uses.
- `Gauge({ value, max, marker, tone, label })`: A progress bar with an optional marker (for example a forecast), and an over-the-limit state.
- `Stack({ parts, label })`: One stacked bar for parts of a whole; a part with `hatched` is drawn as unknown (dashed).
- `BarList({ items, selected, onSelect, label, empty = "Nothing to show)`: Horizontal bars with labels and values; hover shows the full label, click selects (for drill-down). Values may be negative (a decrease): drawn from the middle when any is negative.
- `Columns({ points, selected, onSelect, height = 160, label, format, })`: Vertical bars over periods (months, days). Click selects a period; a null value is a dashed stub, never zero.
- `Disclose({ title, children, open, className })`: Details on demand: a quiet row that opens in place.
- `HowTo({ children, title = "How these figures are worked out" })`: "How this is worked out": definitions and sources, closed by default.
- `Sev({ level })`: Severity as a short coloured word.
- `Switch({ options, label })`: A segmented switch whose options are links (the choice lives in the address).

### [network-rules.tsx](../../web/src/app/aws/network-rules.tsx)

Network placement and permitted traffic for one AWS resource. Replaces a stack of folded cards with: where it sits (one line, VPC → subnet → zone → addresses), every security-group rule in one table that reads like a sentence (direction, protocol, ports, from/to, via which group, why), then routes, the network ACL and its interfaces side by side. Rules are configuration, never proof of traffic. Same R360 data as before.

*192 lines · no unit test of its own*

- `NetworkPanel({ n })`

### [resource-boxes.tsx](../../web/src/app/aws/resource-boxes.tsx)

Resource details: the parts of one AWS resource's page. A strip of signals first (what is happening), then what needs attention in four layers (what, why it matters, what to do, the evidence), then boxes that stay open: storage with allocated capacity apart from measured use, health and metrics, identity, OpsX context and the configuration. Raw AWS records open in a drawer. Nothing here is estimated: a value OpsX didn't read is "not read".

*336 lines · no unit test of its own*

- `lookOfType(type)`
- `concernsOf(x)`: Everything on this resource that needs a look, worst first. Only from what AWS (or the server) reported.
- `Attention({ items })`
- `Signals({ x, concerns })`
- `storageVolumes(x)`
- `StorageBox({ x })`
- `HealthBox({ x })`
- `IdentityBox({ x })`
- `OpsxBox({ x })`
- `ConfigBox({ x })`
- Types: `Concern`

### [resource-parts.tsx](../../web/src/app/aws/resource-parts.tsx)

AWS Resource 360° parts in the V3 language: what changed (OpsX's diffs, CloudTrail calls, AWS Config history) and how the resource connects (what it depends on, what depends on it, every link with the AWS call it came from). API: GET /api/aws/resource360/:row; source labels from pages/AwsResource360.tsx.

*289 lines · no unit test of its own*

- `SrcV3({ s })`: Where a fact comes from, always next to it.
- `ActivityV3({ x })`
- `RelationsV3({ x })`


## app/pages

One file per page or workspace.

### [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx)

Settings › Integrations & access (S5). "Where do I set up what OpsX may read or run, and with which rights?" One place that lists every access set-up. Each one keeps its own page, rules, approvals and audit; this page only points to them, so nothing is duplicated and no permission changes here.

*67 lines · no unit test of its own*

- `AccessHubPage()`

### [Admin.tsx](../../web/src/app/pages/Admin.tsx)

Administration (V3). Users & roles (admin): "Who can see and do what?" Audit log (leads): "Who did what, when?" (append-only). Platform health (leads): "Is OpsX itself working? If OpsX is blind, it says so." My account. Email sign-in (admin). Owner APIs: /api/users (+ reset-password, PATCH username/name/email/role/disabled), /api/audit, /api/platform. Every change is audited by the API; nobody can change their own role or disable themselves here.

*466 lines · no unit test of its own*

- `AdminFrame({ title, tone, sub, actions, children })`
- `UsersPage()`
- `AuditPage()`
- `PlatformPage()`
- `AccountPage()`
- `EmailSignInPage()`

### [Auth.tsx](../../web/src/app/pages/Auth.tsx)

Sign-in screens (V3): first admin, sign in, change password. Owner APIs: /api/auth/setup, /api/auth/login, /api/auth/password. Nothing here is remembered in the browser; the session is an HTTP-only cookie set by the API.

*194 lines · no unit test of its own*

- `USERNAME_HINT`
- `USERNAME_PATTERN`: Same rule as the API (usernames are stored in lower case).
- `SetupScreen()`
- `LoginScreen()`
- `ChangePasswordFields({ onDone, className })`
- `ChangePasswordScreen({ forced })`

### [Automation.tsx](../../web/src/app/pages/Automation.tsx)

Automation Studio (V3). Workflows, runs and approvals, playbooks, servers and access, allowed commands, API integrations. Nothing here runs by itself: every run on a server or API goes through an approved rule and, where the policy says so, an approval by someone other than the requester. All writes are audited by the API.

*798 lines · no unit test of its own*

- `AutomationFrame({ title, tone, sub, actions, children })`
- `AllowedCommandsPage()`
- `PlaybooksPage()`
- `ApiIntegrationsPage()`
- `RunsApprovalsPage()`

### [Aws.tsx](../../web/src/app/pages/Aws.tsx)

Infrastructure & Cloud · AWS (V3). Read-only: OpsX never changes AWS from these views; every number was read from AWS by OpsX, nothing is sampled. Command Center: "What in this AWS account needs me now, and what is it touching?" (GET /api/aws/command-center). Explore: everything discovered, as an inventory, a map, compute and storage health, alarms and changes (GET /api/aws/accounts, /api/aws/resources, /api/aws/inventory). Security, Cost and Accounts each have their own part below; operations embed pages/AwsControl.tsx.

*877 lines · no unit test of its own*

- `AwsSection()`

### [AwsCost.tsx](../../web/src/app/pages/AwsCost.tsx)

Infrastructure › Cloud › Cost. "What does AWS cost us, what is covered, what will we pay, and whose is it?" Every amount is AWS's own number (Cost Explorer, Budgets, the Billing API, Cost Optimization Hub) or an OpsX sum of AWS numbers, labelled. Estimates say "estimate"; spend, credits, budget remaining and the payable range are separate figures and never added together. Data: GET /api/aws/billing/:id/finance (Phase 5 model) and /cost (usage types, increases, reconciliation, savings), both reading OpsX's stored copy only.

*1057 lines · no unit test of its own*

- `money(v, unit)`
- `AwsCostV3({ Frame })`

### [AwsInventory.tsx](../../web/src/app/pages/AwsInventory.tsx)

AWS · Explore · Inventory (V3): "What did OpsX find in AWS, and where is it?" Read only: GET /api/aws/inventory (same filters as before: account, category, search, deleted). Replaces the old ResourceExplorerView inside V3; a row opens the resource's Resource 360°. Unread Regions or services are shown above the list, never as an empty list.

*204 lines · no unit test of its own*

- `Inventory({ accounts, initialCategory })`

### [AwsRegions.tsx](../../web/src/app/pages/AwsRegions.tsx)

AWS · Accounts & access · Regions map (V3): "Where do our AWS accounts run, and which Regions does OpsX read?" Read only: GET /api/aws/regions. Three facts stay apart for every Region: enabled in the account (ec2:DescribeRegions), monitored by OpsX (its Region scope) and affected by an AWS Health event. Health not read means a Region without a marker is not proven healthy. Replaces the old AwsRegionsView inside V3; the map geometry (Natural Earth land, equirectangular) is shared with it.

*261 lines · no unit test of its own*

- `RegionsMap()`

### [AwsResource.tsx](../../web/src/app/pages/AwsResource.tsx)

AWS Resource 360° and investigation (V3). Resource 360° (/aws/resource/:rowId): "What is this resource, how does it fit, is it healthy, what changed, and what can I do?" GET /api/aws/resource360/:rowId. One tab bar: the Workspace (relationship canvas, inspector, health, changes, cost, operations) and the evidence views (every field read from AWS, with its source). Operations open a preview first and go through approval; they are the existing components, unchanged. Investigation (/aws/investigate/:id): finding → impact → evidence → act → verify for one AWS problem. GET /api/aws/command-center. What AWS proves and what OpsX can't confirm stay separate.

*373 lines · no unit test of its own*

- `AwsResourcePage()`
- `AwsInvestigationV3()`

### [Baselines.tsx](../../web/src/app/pages/Baselines.tsx)

Technical baselines (V3). "What must OpsX monitor, and what is waiting for a decision?" Discovery proposes, an authorized person approves; nothing is expected until approved. Owner APIs: GET /api/monitoring-states, /api/baseline/changed, /api/customers/:id/baseline; decisions POST /api/baseline/:id/approve|ignore (SOC lead, admin), POST /api/customers/:id/baseline (manual expectation), level changes via LevelSheet (any engineer).

*566 lines · no unit test of its own*

- `BaselinesPage()`
- `VisibilityPanel({ customerId })`: Six answers, never merged: a gap in monitoring isn't a failure, and all-green checks aren't proof of coverage.
- `CustomerBaseline({ customerId, customerName, canEdit })`

### [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx)

Change History. "What changed, who did it, where, and did it work?" One page for every change made in OpsX (recorded centrally by the API's change recorder), AWS configuration changes OpsX confirmed, workflow runs and change checks: the activity log filtered to changes (GET /api/activity?kind=changes). Each row opens in place with who, when, where, previous and new values, the evidence and the result, and can go to a manager. What managers were sent lives in the same page (Shared with me, Sent by me). Change requests and the operations queue keep their own pages for the approvals critical work still needs; the strip at the top leads there.

*459 lines · no unit test of its own*

- `ChangeHistoryPage()`

### [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx)

Links from other pages into the read-only explorers. They appear only when the explorer is set up for that Splunk or server and your role may view it; otherwise they say so, never a dead link.

*226 lines · no unit test of its own*

- `RelatedPanel({ situationId })`: On an investigation: where it runs, how the Splunk service was last seen, the configuration and logs that may explain a problem of this kind, and recent operations on that Splunk. All leads ("may explain"), never a cause.
- `SavedEvidence({ items })`: Investigation › Evidence: what a file or an effective view said when someone saved it (read on the server by OpsX).
- Types: `Evidence`

### [Connect.tsx](../../web/src/app/pages/Connect.tsx)

Add connection (ADR-0021). One question: "What is OpsX connecting right now, and does it need me?" One button, one command. The command finds out where it runs; this page only follows and asks when a person is needed. Owner API: /api/enrollments.

*450 lines · no unit test of its own*

- `ConnectPage()`

### [Connections.tsx](../../web/src/app/pages/Connections.tsx)

Administration · Connections (V3). Onboarding & doctor, the connections themselves, notifications and the integration catalog. Owner APIs: /api/connections (+ /test, /discover, /notify-test, /trust-certificate), /api/onboarding/:customer, /api/customers, /api/issues. Reading is read-only; secrets are stored sealed and never returned. Writes are role-checked and audited by the API. Technical baselines live at /connections/baselines.

*723 lines · no unit test of its own*

- `ConnectionsFrame({ title, tone, sub, actions, children })`
- `OnboardingPage()`
- `ConnectionsPage()`
- `NotificationsPage()`
- `IntegrationsPage()`

### [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx)

Customer allowance (ADR-0025): "Is this customer within the daily ingestion its contract allows?" Three limits stay apart: the customer allowance (all the customer's data), each Splunk's licence (what Splunk enforces) and optional index allowances (inside the customer allowance, never added to it). Owner APIs: GET /api/customers/:id/ingestion, GET|POST /api/customers/:id/ingestion-scope, POST /api/customers/:id/baseline (kind customer_allowance).

*332 lines · no unit test of its own*

- `CustomerAllowancePanel({ customerId, compact })`
- `CustomerAllowanceSheet({ open, customerId, onClose, onSaved })`: Set the customer allowance and choose what counts (indexes on a shared Splunk). Admin and SOC lead save; others request.

### [Customers.tsx](../../web/src/app/pages/Customers.tsx)

The customer list and the customer workspace: overview, environment, telemetry, problems, evidence, set-up.

*1561 lines · no unit test of its own*

- `CustomersPage()`
- `CustomerPage()`
- Types: `MatrixRow`

### [Delivery.tsx](../../web/src/app/pages/Delivery.tsx)

Delivery check (V3). "Did we receive this source's logs between T1 and T2, and what proves it?" Owner APIs: GET /api/delivery/sources, POST /api/delivery (engineers and up), GET /api/delivery, GET /api/delivery/:id, GET /api/delivery/public-key. Read-only searches on the customer's own Splunk; every answer is stored as proof with a SHA-256 fingerprint and an Ed25519 signature. Time the index no longer keeps is "not verifiable", never 0.

*559 lines · no unit test of its own*

- `DeliveryPage()`

### [Home.tsx](../../web/src/app/pages/Home.tsx)

Home · Command Center, in the OpsX design language (docs/frontend/design-language.md). Question: "What is happening, what matters, and what do I do next?" The brief answers it in one sentence; the panels below support it, each in its own shape. Read only. Owner APIs: /api/situations + /api/issues (problems), /api/portfolio, /api/console/overview, /api/ingestion/fleet, /api/aws/accounts, /api/aws/command-center.

*619 lines · no unit test of its own*

- `HomePage()`
- `PathView({ rows, envOf, portfolio, problems })`: Source → collection → Splunk → OpsX for each customer. Purple dashed marks where OpsX suspects the break.
- `IngestChart({ a })`: Daily ingestion against the approved allowance, 14 days ending today. Missing days and an unknown today are drawn.
- `Pulse({ events, brokenSteady })`: Stops and recoveries per source in the last hour (opened / verified recovered events), so flapping is visible.
- Types: `Env`, `Overview`

### [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx)

Ingestion & licensing (V3). Three limits stay apart (ADR-0025): the customer allowance (all of a customer's data), the capacity of each Splunk licence, and optional index allowances. None is derived from another. Reads: GET /api/ingestion/fleet, /api/telemetry/licence?customerId= (today's contributors and hours, from Splunk's licence log), /api/infrastructure/:id?hours=168 (disk history, for the capacity warning).

*697 lines · no unit test of its own*

- `riskOf(r)`
- `IngestionFrame({ title, tone, sub, children })`
- `IngestionPage()`
- `AllowanceFocus({ r, licenceMib, compact })`: One allowance, so the answer reads before the numbers: where today ends against the allowance, how sure that is, how it compares with usual, and what is driving it. Contributors and hours come from Splunk's licence log.
- `CustomerIngestion({ customerId })`: The ingestion tab of Customer 360°: the same analysis, compact, with a picker when the customer has several.
- `CapacityPage()`
- Types: `Allowance`

### [IngestionAnalysis.tsx](../../web/src/app/pages/IngestionAnalysis.tsx)

Ingestion analysis for one customer: what drives the volume, how it compares with earlier periods, which days were unusual, where the month is heading, and what to do about it. Every figure says whether it is measured (Splunk's licence usage log), estimated (a projection from measured days) or not attributed (Splunk squashed host or source). The customer allowance and the shared Splunk licence stay separate limits. Reads: GET /api/customers/:id/ingestion (allowance, 30 days) and GET /api/customers/:id/ingestion/breakdown (contributors).

*258 lines · no unit test of its own*

- `IngestionAnalysis({ customerId })`

### [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx)

Investigation detail pages (V3). Alarm (/issues/:id): "Why is this not Healthy, what did OpsX already check, and what next?" GET /api/issues/:id. Situation (/issues/situations/:id): "What is the probable root cause of these alarms, what does it harm, what was ruled out, and has it recovered?" GET /api/situations/:id, /api/issues/:root, /api/issues/:root/volume. Writes (engineers and up): acknowledge, assign, merge, split, notes, confirmed cause, re-run the read-only investigation. Causes come from explicit rules, never AI, and stay hypotheses until an engineer confirms them. Evidence lanes, before/after, cause map, seen before and the cause form are V3 parts (../investigation-parts.tsx).

*948 lines · no unit test of its own*

- `AlarmPage()`
- `SituationPage()`

### [Investigations.tsx](../../web/src/app/pages/Investigations.tsx)

Investigations (V3). Open alarms: "What failed, and what should I open first?" One row per problem (a situation groups related alarms under one probable cause); every alarm is one click below. Situations: "Which problems share one cause, and who is handling them?" Owner APIs: GET /api/situations, /api/issues; writes POST /api/maintenance, /api/maintenance/:id/end (leads), /api/situations/:id/cause (engineers, after a verified recovery). Acknowledged is not recovered: recovery needs consecutive healthy checks.

*512 lines · no unit test of its own*

- `InvestigationsFrame({ title, tone, sub, actions, children })`
- `AlarmsPage()`
- `SituationsPage()`

### [Lab.tsx](../../web/src/app/pages/Lab.tsx)

Administration · Lab & scenarios (V3). "Does OpsX react correctly when we break things on purpose?" You cause the failure on the AWS lab by hand; OpsX proves each expected reaction from its own issues and investigations. It never sends commands to the lab. Owner APIs: GET /api/lab, POST /api/lab/runs, POST /api/lab/runs/:id/finish (not viewers), GET /api/infrastructure, GET /api/customers.

*211 lines · no unit test of its own*

- `LabPage()`

### [LevelSheet.tsx](../../web/src/app/pages/LevelSheet.tsx)

Reporting level editor (V3). Any engineer changes how long a source may be silent, with a reason; every change is a new version kept with who, when and why. For an expected log type, the role (security data or health) too. Owner APIs: POST /api/baseline/:id/level, GET /api/baseline/:id/history. Non-modal sheet: a modal one locks scrolling with an inline <style> that the CSP (style-src 'self') blocks.

*155 lines · no unit test of its own*

- `LevelSheet({ item, onClose, onSaved })`
- Types: `LevelItem`

### [Operations.tsx](../../web/src/app/pages/Operations.tsx)

Operations (V3). Change requests: "What waits for a decision?" Scheduled: "What is approved, and what still has to be done or verified?" History: "What was changed, by whom, decided by whom, with what result?" (GET /api/changes, CSV export). Activity log: "What happened, who did it, and what can't OpsX see?" (GET /api/activity, /facets, /visibility, /export). Engineers describe a change; a SOC lead or admin who didn't write it decides. Approval never runs anything on a customer system and never mutes alerts by itself. Activity without an approved change is labelled as such, never as "unauthorized".

*477 lines · no unit test of its own*

- `ChangesPage({ section })`
- `ChangeShell({ page })`
- `ActivityPage()`

### [ProblemPanel.tsx](../../web/src/app/pages/ProblemPanel.tsx)

One problem in a side panel beside the Open alarms queue (pattern: Splunk ES finding side panel, Cloudscape split view): what happened, whose it is, expected vs observed, the probable cause (a hypothesis), who may be affected, recent changes, the alarms inside and how recovery is verified. Read only: GET /api/issues/:id for the root alarm. Acknowledging, assigning and confirming a cause stay on the full page, with their role checks and audit.

*300 lines · no unit test of its own*

- `ProblemPanel({ problem, onClose })`

### [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

Infrastructure › Recovery & Portability (ADR-0016, ADR-0026 amendment 1). One workspace: the environment as a tree to tick, Back up now, Save schedule, storage (RecoveryWorkspace.tsx). /recovery/:id keeps one server's discovery details and agent set-up. OpsX restores nothing: an engineer restores from S3 on their own. Owner API: /api/recovery.

*486 lines · no unit test of its own*

- `bytesText(n)`
- `RecoveryPage()`

### [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

Backups to S3 with Restic (ADR-0016 amendment 4, ADR-0026): requests and progress, history with the six results, keys and storage. Owner API: /api/recovery/*. Data goes from the server straight to S3; OpsX plans, approves, verifies (reads every file back from S3), keeps retention and storage use, and makes retrieval commands. Backups made before S3 (packages, format opsx-recovery/1) stay listed and downloadable as they were. OpsX never holds a private key.

*442 lines · no unit test of its own*

- `Results({ p })`: The six results of a backup, each on its own (ADR-0026 §5): none implies another.
- `RestoreTest({ p, busy, act })`: An engineer restored this backup on a separate machine: record the result (OpsX restores nothing itself).
- `bytes(n)`
- `STATE`
- `evidence(p)`: A backup's state, in words. Verified = complete on the server and every file read back intact from S3.
- `useAct(reload)`
- `JobsPanel({ serverId, servers = null, rows: given, reload: given2 })`: Requests and progress. `servers`: only these servers' jobs; null = all, OpsX's own included. `rows` + `reload`: the list the page already holds (the Recovery workspace: one refresh for the tree and this list).
- `PackagesPanel({ serverId, appKey: app, bare, openFirst, servers = null })`: Backup history. `servers`: only these servers' backups (the environment selector); null = all, OpsX's own included.
- `S3BackupActions({ p, busy, act, role })`
- `OlderPackage({ p, busy, act, role })`: A package made before backups moved to S3: kept as it was (format opsx-recovery/1, opened with opsx-restore).
- `KeyGenerator({ hasPrimary, onDone })`: A recovery key made in this browser: the private key file is offered as a download and never leaves the page (no request carries it; it is dropped from memory after the public key is registered).
- `Obsolete({ list, admin, reload })`: Repositories whose item is gone from discovery: kept until an admin retires one, which OpsX allows only after proving every file of it is in a newer backup of the item that holds it now.
- Types: `PackageRow`, `JobRow`, `Setup`, `S3Usage`, `Act`, `StorageCheck`, `StorageView`

### [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx)

Recovery & Portability (ADR-0026): environment backup management, visualisation and storage monitoring. Five views instead of stacked sections: - Environment: one card per customer, shared infrastructure and OpsX itself, each saying what exists, what is backed up and what is missing; opening one shows its servers as cards, every item with its status, its size on the server and in S3. Tick items (or a whole card) to back them up now or on a schedule; - Storage: what S3 really holds (measured over all object versions), the monthly estimate, by customer and by server and application, growth from the daily measurements, versions and retention; - Schedules, Activity & history, Settings.

*601 lines · no unit test of its own*

- `RecoveryWorkspace()`

### [Reports.tsx](../../web/src/app/pages/Reports.tsx)

Reports: choose one, read it on screen, export it.

*202 lines · no unit test of its own*

- `ReportsPage()`

### [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

Search. One question per view: Search: "What does this search return on each Splunk, right now?" · Library: "Which searches can we reuse, and which are approved?" · Macros: "What are this Splunk's macros, and who may change them?" · Runs: "What was searched, where, by whom, and what came back?" · Access: "Who may search which Splunk?" Results from several Splunks are always shown apart, each labelled with its Splunk. This is not federated search.

*1024 lines · no unit test of its own*

- `SearchStudioPage()`

### [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx)

Server files (ADR-0015), inside a server's workspace. One question per view: Explorer: "What is on this server's disk: files, contents, owners and permissions?" · Access: "Which servers have the file reader, through what, and who may look?" Read-only. Every server, not just Splunk. The reader runs on the server as the unprivileged user opsx-fsread and hides secret values before anything leaves the server.

*245 lines · no unit test of its own*

- `ServerFilesPage()`

### [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx)

Server workspace: one place per machine. A server is registered once (the server registry, /api/servers); its Splunk, its files (both readers, kept separate on the server) and its AWS instance link to it. Reached from a customer's Environment, Customers › Servers (All customers) or an investigation. Reads only; every action keeps its approvals (Splunk control runs through the operations engine).

*688 lines · no unit test of its own*

- `ownerOf(s)`: Whose server this is, from the registry: a customer's, or (no customer) internal or shared by its `ownership` tag.
- `ServersPage()`: Customers › Servers (with All customers): every registered server, shared ones too, each opening its workspace.
- `CustomerServers({ customerId, from })`: Customer › Environment: this customer's servers and the shared ones it relies on. Each opens the server's own workspace; "Back to <customer> · Environment" returns here.
- `ServerWorkspacePage()`: /servers/:id/<section>. A customer's server lives inside that customer's workspace (/customers/:cid/environment/server/:id?tab=), whichever page links to it; this address forwards there with its view, file and "Back to".
- `ServerWorkspace({ id, view, hrefFor, inCustomer })`: One server: its one implementation, standalone or inside its customer's workspace (`inCustomer`).

### [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

Automation Studio · Servers & access (V3). "Which servers can workflows run commands on, and through which execution connection?" Reaching a server allows nothing by itself: every command must pass the allow-list. Owner APIs: /api/servers, /api/servers/candidates, /api/execution-bindings, /api/customers. Writes are role-checked and audited by the API (servers: SOC lead or admin; bindings and host keys: admin). Sheets are non-modal (CSP).

*672 lines · no unit test of its own*

- `ServersAccessPage()`

### [SourceDetail.tsx](../../web/src/app/pages/SourceDetail.tsx)

Telemetry · Source detail (V3). Question: "Is this source delivering everything OpsX expects from it, and since when not?" A source is a host, an index or a sourcetype of one customer, with every expectation OpsX holds about it. Reads: GET /api/telemetry/sources/:customerId/:type/:name?hours=. Write: POST /api/delivery (a bounded, read-only Splunk search that stores a signed record). Tabs live in the URL.

*821 lines · no unit test of its own*

- `SourceDetailPage()`

### [Splunk.tsx](../../web/src/app/pages/Splunk.tsx)

Infrastructure & Cloud · Splunk (V3). Environments: "Is each customer's Splunk reachable and working?" Environment: "What does OpsX read from this Splunk, and why is it under pressure?" Lost access is "Integration unavailable", never "Splunk down". Splunk's own health (the application) and the server under it are judged apart. Owner APIs (read only): GET /api/console/overview, /api/infrastructure, /api/infrastructure/:id?hours=, /api/telemetry/scheduled-searches, /api/logs/splunkd/:id, /api/splunk/forwarders.

*853 lines · no unit test of its own*

- `SplunkFrame({ title, tone, sub, actions, children })`
- `EnvironmentsPage()`
- `EnvironmentPage()`: /splunk/:id. A customer's Splunk lives inside that customer's workspace (/customers/:cid/environment/splunk/:id), whichever page links to it (the Splunk list, the server it runs on, a problem, search).
- `SplunkWorkspace({ id, inCustomer })`: One Splunk environment: its one implementation. Standalone for a shared Splunk; inside the customer's workspace for a customer's own (`inCustomer`), where the customer's sections stay above it and its views are the second row.
- `InCustomerFrame({ children })`: A resource shown inside a customer's workspace: the customer page already draws the page frame.
- `EnvOverview({ e, here })`: What OpsX reads from one Splunk: application, server, problems, last read, then one card per Splunk view.
- `CustomerSplunkV3({ customerId, from })`: A customer's Environment › Splunk: the same cards as the Splunk list, each opening the one Splunk workspace (no second copy of its views inside the customer). Shared Splunks the customer's data passes through are marked.

### [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

Splunk configuration, inside a Splunk's workspace. Read-only. One question per view: Explorer: "What do this Splunk's configuration files and logs say?" · Effective: "Which settings does Splunk end up with after precedence, from which file, and is that what it reports?" · Access: "Who may look, and through what?" Everything comes from the read-only reader on the Splunk server; secret values arrive already hidden.

*1594 lines · no unit test of its own*

- `fieldCls`
- `CopyButton({ text, label, className })`
- `SplunkConfigPage()`
- `FileExplorer({ base, mode, splunkId, onActive })`: The explorer, shared by the Splunk Configuration Explorer (mode "splunk": paths under SPLUNK_HOME, btool, editing) and the Server File Explorer (mode "server", ADR-0015: paths under /, any registered Linux server).
- `EffectiveView({ splunk })`
- Types: `Target`

### [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

Splunk configuration editing. The workflow on screen: Edit a draft (saved in OpsX only) → see the changes side by side → Validate → Request approval → the operation (approve or Admin Override where permitted → applied by the operator → read back) → Roll back if needed. Nothing here writes to the Splunk server directly.

*422 lines · no unit test of its own*

- `ConfigEditor({ splunkId, path, onClose, onChanged })`
- `ChangesView({ splunkId, onOpenFile })`

### [SplunkConfigExtras.tsx](../../web/src/app/pages/SplunkConfigExtras.tsx)

Additions to the explorers: what a setting means (from the server's own Splunk spec file), the Splunk service as Splunk Control last read it, related splunkd.log lines, and Save as evidence to an investigation.

*273 lines · no unit test of its own*

- `SettingMeaning({ base, conf, keyName, stanza })`: Right panel: the setting on the selected line, explained by this Splunk's own .spec file.
- `KeyWithMeaning({ base, conf, keyName, stanza })`: Effective view: a setting's key with its meaning on demand.
- `ServiceStrip({ service, version, health, startedAt, restOk, splunkId })`: The Splunk service as last read (Splunk Control) and what its REST interface says now. Never a guessed state.
- `RelatedLogs({ base, conf, fileName, evidenceUrl, situation })`: Recent splunkd.log lines from the components that act on this .conf (read on request). Under the viewer, and in an investigation's Related panel. With `evidenceUrl`, the lines can be saved as a log excerpt: OpsX reads and filters them again on the server.
- `EvidenceButton({ url, body, label, situation, compact = false })`: Attach what is on screen to an investigation. OpsX re-reads it on the server (the browser's copy is never stored), with the file's hash and change time. `body` is the request (path + lines, or an effective view).
- Types: `ServiceInfo`

### [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

Splunk Control Center: the Control view of a Splunk environment (/infrastructure/:id?tab=control). One question: "Is this Splunk service up, and can I safely start, stop or restart it here?" Status and logs come from the fixed wrapper on the server plus Splunk's own REST answer; actions are operations (preview → approval → operator → read-back), decided in the same queue as AWS operations (Changes › Operations). Nothing here runs on the server by itself: status and logs only when an engineer asks, actions only through the operator.

*735 lines · no unit test of its own*

- `SplunkControl({ splunkId })`

### [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx)

Infrastructure & Cloud · Splunk (V3), the other four views. Every read is read-only on the customer's Splunk. Server performance: "Are the servers that carry customer data healthy?" GET /api/infrastructure. Diagnostics: "What went wrong inside this Splunk, without the noise?" GET /api/logs/splunkd/:id(?range=), /lines. Scheduled searches: "Did the approved searches run as approved?" (execution only, never detection quality) GET /api/telemetry/scheduled-searches; leads approve proposed searches (POST /api/baseline/:id/approve). Forwarders: what each Splunk reports about forwarders connecting to it. GET /api/splunk/forwarders.

*909 lines · no unit test of its own*

- `ServerPerformancePage()`
- `ForwardersPage()`
- `ScheduledSearchesPage()`
- `DiagnosticsPage()`: diagnostics live with the Splunk server they read, as its Diagnostics view (EnvironmentPage), where the engineer already has the server in context. The old shared address opens the chosen server's view.
- `SplunkDiagnostics({ server })`: splunkd.log diagnostics for one Splunk server: patterns, new or rising errors, where they come from, the real lines.

### [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx)

Telemetry workspace (V3): one frame (header + tabs) for every telemetry view. Here: the fleet overview, Matrix, History, Volume & quality, Blind spots. Sources is TelemetrySources.tsx, Delivery check is Delivery.tsx. Owner APIs: /api/telemetry/matrix, /telemetry/history, /console/volume-quality, /console/blindspots. Read only.

*1356 lines · no unit test of its own*

- `TelemetryFrame({ title, tone, sub, actions, children, })`
- `factText(f)`: "Windows (inferred)": the basis is always visible, so a guess never reads as a fact.
- `MatrixPage()`
- `ExportMenu({ onCsv, onPng, onPrint })`: CSV, PNG and print in one small menu. Only the formats a view supports are offered.
- `HistoryPage()`
- `VolumeQualityPage()`
- `blindByCustomer(d)`: Which customers the blind spots belong to, most first: the fleet question the category cards can't answer with many customers. Each opens that customer's own Blind spots.
- `BlindSpotsPage()`
- `TelemetryFleetPage({ mode })`
- Types: `ProfileFact`, `HostProfile`

### [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx)

Telemetry · Sources (V3). Question: "Is every expected source sending?" Reads: GET /api/telemetry (expected sources and their latest results), /baseline/visibility (proposals waiting), /telemetry/log-types (learned log types), /telemetry/history (12-hour strips), /telemetry/source/:id (detail). Writes, unchanged from old OpsX and each role-checked on the server: POST /baseline/visibility/approve (leads), /baseline/:id/approve (leads), /baseline/exceptions (engineers and leads, with a reason), level edits in LevelEditor.

*1156 lines · no unit test of its own*

- `TelemetrySourcesPage()`

### [Topology.tsx](../../web/src/app/pages/Topology.tsx)

Infrastructure & Cloud · Topology (V3). One graph from /api/topology for every view, so the fleet, a customer's architecture, telemetry flow, impact and dependencies never disagree. The canvas (topology/Canvas.tsx) gives hover cards, lit paths, zoom, pan and fit. Only recorded or discovered links are drawn; a link never gets a health colour. Writes (engineers and up, audited): add a component, link two resources, save or reset a layout.

*722 lines · no unit test of its own*

- `FleetPage()`
- `ArchitectureCanvas({ customerId, embedded })`
- `ArchitecturePage()`
- `CustomerTopologyV3({ customerId })`
- `FlowPage()`
- `ImpactSection({ customerId, issue, node, compact })`: What a problem (or a resource failing) could reach. Also the Impact view of an investigation (`compact`).
- `ImpactPage()`
- `DependenciesPage()`
- `AwsNetworkPage()`

### [Workflows.tsx](../../web/src/app/pages/Workflows.tsx)

Automation Studio · Workflows (V3). "Which workflows do we have, are they live, and how did they last run?" Owner APIs: GET /api/workflows, GET /api/workflows/catalog; create / duplicate (engineer and up), delete (SOC lead, admin). The visual editor at /workflows/:id is the existing canvas inside the V3 frame (it holds the build, test, publish and run flows).

*203 lines · no unit test of its own*

- `WorkflowsPage()`
- `WorkflowEditorPage()`: The visual editor: breadcrumb and Automation tabs in V3, the existing canvas, inspector and run panels inside.


## app/recovery

Views of the Recovery & Portability workspace.

### [history.tsx](../../web/src/app/recovery/history.tsx)

Recovery › Activity & history: a summary first (running, succeeded and failed this week, data added, typical duration), backups in progress with a progress bar, then every backup as a timeline by day with its customer, size, new data and duration. Filters by customer, result and text. A backup's checks, files, verification and restore tests open on click; nothing technical is shown by default. Approvals stay in "Running and waiting".

*159 lines · no unit test of its own*

- `ActivityView({ w, reload })`

### [schedules.tsx](../../web/src/app/recovery/schedules.tsx)

Recovery › Schedules: one card per schedule saying what it protects, how often and when (with its time zone), what it keeps, how the last run went and when the next one is, with Run now, Edit, Pause and Remove beside it. The form validates as you type and can pick what to protect itself (customers, OpsX, everything), so a schedule no longer has to start from ticks in Environment.

*232 lines · no unit test of its own*

- `often(s)`
- `covers(sel, w)`: What a selection covers, in words.
- `inText(iso, now)`: A time ahead, in words ("in 7 h").
- `ScheduleCards({ w, reload, onEdit, onNew })`
- `ScheduleForm({ open, onOpenChange, w, selection, editing, type, secrets, )`: Create or edit a schedule. `selection` comes from Environment's ticks; without one the form offers groups to pick.

### [settings.tsx](../../web/src/app/recovery/settings.tsx)

Recovery › Settings: one box per concern, each with its state and its actions: where backups go (S3), whether that storage is healthy, repository upkeep, recovery keys, repositories no longer used, discovery and program signatures. Destructive actions are red, ask first and need a password where the server says so. All controls and safeguards are the same as before (admin-only where they were, passwords, retention, escrow).

*265 lines · no unit test of its own*

- `SettingsView({ w, reload })`
- `NotConnected({ list })`: Servers without the recovery agent: the count and a few names, the rest one click away (there may be hundreds).

### [storage-view.tsx](../../web/src/app/recovery/storage-view.tsx)

Recovery › Storage: what S3 holds, grouped by customer. Each customer shows its subtotal, its backups and their state; inside a group the servers and applications sort by size, number of backups or the newest complete backup. Filters by customer, server, kind and backup state; selecting a customer in the chart filters the list. Three sizes stay apart: original (one copy of the newest backups), what Restic keeps (deduplicated, compressed) and what S3 physically holds (every object version). Each repository is counted once.

*244 lines · no unit test of its own*

- `StorageView({ b, error, items })`

### [types.ts](../../web/src/app/recovery/types.ts)

Recovery & Portability: the shapes /api/recovery/workspace and /api/recovery/storage/breakdown return.

*49 lines · no unit test of its own*

- `TONE`
- `WORD`: The four words the owner asked to tell apart, plus the in-between states.
- `OPSX`
- `good(s)`
- `attention(s)`
- `money(n)`
- `groupRank(id)`: Customers by name, then shared infrastructure, then OpsX's own (internal) last: works for any number of customers.
- `byGroup(a, b)`
- `kindOfKey(key)`: What kind of thing an item key names: Splunk, a database, a container project, folders, system settings, OpsX.
- Types: `State`, `Item`, `Server`, `Other`, `Sel`, `Schedule`, `Workspace`, `Breakdown`


## app/report

The report system: reading a page into a document, paging, figures, export.

### [capture.ts](../../web/src/app/report/capture.ts)

Read a page into a report document: its answer, its sections, figures, tables, lists and facts as text, its charts and matrices as their data (source.ts), and only diagrams as pictures. Controls, navigation and buttons are never read; what they are set to becomes "Applied filters". Because it reads what the engineer is looking at, a report can't show more than that account was given.

*291 lines · no unit test of its own*

- `toneIn(el)`: The state an element shows: its own, or the worst of the states inside it.
- `chunks(el)`: The pieces of text inside an element, one per visual block ("name", "host · index"), in reading order.
- `cellOf(el)`
- `filtersOf(root)`: What the page's filters are set to, in words: selects not on their first choice, searches, pressed choices.
- `capture(root, base)`: Read `root` (the page, or one panel) into a document. One task: the page never shows the reading.
- Types: `Captured`

### [figures.tsx](../../web/src/app/report/figures.tsx)

Charts for paper: plain SVG with fixed ink colours, drawn from the same data as the screen's charts. Every state has its own shape or pattern as well as its colour, so a greyscale print still reads. A missing value is a dashed stub.

*261 lines · no unit test of its own*

- `INK`
- `TONE`
- `STATE_WORD`
- `Mark({ s, size = 9 })`: A state as a shape: dot, triangle, diamond, dashed ring, square. Always beside its word.
- `Key({ items })`
- `Bars({ b, w, id })`
- `Lines({ b, w, timeZone })`
- `Lanes({ b, w, id, timeZone })`: States over time, one lane per check: the pattern and the key tell them apart without colour.
- `Share({ b, w, id })`
- `MatrixMark({ mark, s, soft })`: One matrix cell: the state's letter or sign in its own box, outlined when it isn't a judged result.

### [generate.tsx](../../web/src/app/report/generate.tsx)

"Report": one action on every page with evidence. It reads the page (capture.ts), shows the finished A4 pages, and gives them as PDF (through the browser's print dialog), PNG, CSV or to a manager. The server cleans every copy; a report that leaves this screen is first recorded and signed, so paper and record are the same document. No new page: this is a full-screen preview over the page you are on, and Reports lists what was made.

*353 lines · no unit test of its own*

- `openReport(r)`: Open the preview: for the whole page, for one part of it, or for a stored report.
- `ReportButton({ target, own, label = "Report", className, variant = "outli)`: The same button wherever one part of a page is its own document (a proof, a side panel).
- `canReport(path, search)`
- `PageReport()`
- `ReportHost()`: Mounted once by the shell.

### [model.ts](../../web/src/app/report/model.ts)

A report document: text, figures, tables and chart data, never page markup. The preview, the printed pages, the CSV, the stored copy and the server's cleaning (server/src/assurance/report-clean.ts) all use this one shape, so what is printed is what was recorded.

*202 lines · tests: [model.test.ts](../../web/src/app/report/model.test.ts), [elk.test.ts](../../web/src/topology/elk.test.ts), [model.test.ts](../../web/src/topology/model.test.ts)*

- `worstOf(tones)`: Several states in one row: the worst one speaks for it. A good first word must never hide a failure beside it.
- `cellText(c)`
- `isWay(text)`: The words of a link or button that only leads somewhere ("Details →", "Open the report", "Show all 52"). Exact interface phrases only: a problem called "Open SSH port to the internet" is evidence and must stay.
- `squash(s)`: One line of text. "click to list only these" means nothing on paper; a separator with nothing beside it goes too.
- `tidy(sections)`: Drop what a document doesn't need: empty blocks, a sub-heading with nothing under it, the same line twice in a row.
- `isWide(doc)`: Wide content decides the paper: more than 7 table columns or 19 matrix columns, or a very wide diagram.
- `splitColumns(count, perPart)`: Columns that don't fit go to further parts; the first column (what the row is) repeats in each.
- `paginate(pieces, height, first)`: Put measured pieces on pages of `height` (the first page has less: the letterhead). Rows never split, a head repeats on every page its rows reach, a heading never stays alone at the foot of a page, and no page is left blank.
- `docCsv(doc, ref)`: Every table, figure and chart of the document as CSV rows, under the same header lines as every OpsX CSV.
- `FINDING`
- Types: `Cell`, `Stat`, `MatrixRowData`, `Block`, `Section`, `ReportDoc`, `Piece`, `Fragment`

### [paper.tsx](../../web/src/app/report/paper.tsx)

The paper (A4): real pages in the preview, the same pages on the printer. Content is measured once at the page's width, then placed (model.ts paginate): rows never split, table and matrix heads repeat, a matrix or table too wide for a page continues in further parts with its first column repeated. The browser only prints finished pages, so nothing depends on its print settings (no background graphics needed: every mark is drawn).

*337 lines · no unit test of its own*

- `stampOf(iso, timeZone)`
- `Paper({ doc, reference, fingerprint, onReady })`: The finished pages. Measures off-screen first; `zoom` is the caller's (the preview fits the window, print is 1).
- Types: `PaperProps`

### [snapshot.ts](../../web/src/app/report/snapshot.ts)

An element as one self-contained SVG (its computed styles written into it), in the light theme. For diagrams that have no data form (maps, relationship graphs) and for saving a report page as PNG. An <img> of it can't run anything.

*159 lines · no unit test of its own*

- `inLight(fn)`: Run `fn` while the page computes its styles in the light theme, without motion and without painting.
- `toSvg(el, background)`
- `diagram(svg, view)`: A pan-and-zoom diagram drawn whole, whatever part of it is on the screen: `view` is the group the zoom moves. One picture per page height, so a long fleet stays readable instead of shrinking to a stripe.
- `asDataUrl(b)`
- `toPng(src, w, h, scale)`: A self-contained SVG as a PNG at twice its size (sharp on a slide or in a ticket).

### [source.ts](../../web/src/app/report/source.ts)

How a page gives a report its evidence. Nothing here draws anything: - a chart, matrix or diagram registers its own data (useBlock), so paper gets the numbers, not a picture of a screen; - a page adds what only it knows (useReportFacts): the resource, findings, causes, steps, proof; - while a report is read, tables show every filtered row instead of one page of them (useWholeTable).

*115 lines · no unit test of its own*

- `blockOf(el)`
- `useBlock(make)`: A ref for the element that stands for this data in a report. `null` leaves the element out.
- `pageFacts()`: Only what a page really knows counts: an undefined field never hides an outer one.
- `useReportFacts(f, base)`: The innermost page wins, field by field. A workspace around it (a customer) gives its facts as `base`.
- `ROWS_MAX`
- `useWholeTable()`: True only while a report reads the page.
- `capAll(n)`: A list that stops at `n` on the screen ("Show all 52") holds all of it in a report. Works in any component that reads data: useLoad re-renders it while a report reads the page.
- `withWholeTables(fn)`: Run `fn` with every table showing all its rows, in one task, so nothing of it reaches the screen.
- `useAllTabs()`: True while a report is prepared: a page with views of one object then draws all of them, so none is missing.
- `withAllTabs(root, fn)`: Open every view, wait until what they read has arrived (at most 8 s), run `fn`, and put the page back.
- Types: `ReportFacts`


## components/ui

Base components (shadcn/ui on Radix), limited to what is used.

### [avatar.tsx](../../web/src/components/ui/avatar.tsx)

A round user picture with initials.

*39 lines · no unit test of its own*


### [badge.tsx](../../web/src/components/ui/badge.tsx)

A small label.

*40 lines · no unit test of its own*


### [breadcrumb.tsx](../../web/src/components/ui/breadcrumb.tsx)

Breadcrumb parts for the header.

*76 lines · no unit test of its own*


### [button.tsx](../../web/src/components/ui/button.tsx)

Buttons and links that look like buttons, in every variant and size.

*62 lines · no unit test of its own*


### [card.tsx](../../web/src/components/ui/card.tsx)

A panel with title, text and content.

*50 lines · no unit test of its own*


### [collapsible.tsx](../../web/src/components/ui/collapsible.tsx)

A part that opens and closes (Radix).

*18 lines · no unit test of its own*


### [dialog.tsx](../../web/src/components/ui/dialog.tsx)

A modal dialog with focus trap (Radix).

*103 lines · no unit test of its own*


### [dropdown-menu.tsx](../../web/src/components/ui/dropdown-menu.tsx)

Menus (Radix).

*93 lines · no unit test of its own*


### [input.tsx](../../web/src/components/ui/input.tsx)

A text field.

*21 lines · no unit test of its own*


### [separator.tsx](../../web/src/components/ui/separator.tsx)

A dividing line.

*26 lines · no unit test of its own*


### [sheet.tsx](../../web/src/components/ui/sheet.tsx)

A panel that slides in from the side (Radix).

*95 lines · no unit test of its own*


### [sidebar.tsx](../../web/src/components/ui/sidebar.tsx)

The collapsible sidebar and its parts.

*486 lines · no unit test of its own*


### [skeleton.tsx](../../web/src/components/ui/skeleton.tsx)

A placeholder while something loads.

*8 lines · no unit test of its own*


### [table.tsx](../../web/src/components/ui/table.tsx)

Table parts with the house style.

*62 lines · no unit test of its own*


### [tooltip.tsx](../../web/src/components/ui/tooltip.tsx)

Tooltips (Radix).

*42 lines · no unit test of its own*



## console

First-generation components still embedded by pages: charts, tables, cards.

### [SourceTable.tsx](../../web/src/console/SourceTable.tsx)

Telemetry · Sources: one searchable table of everything expected. Index, host and log type stay separate things, and a host can appear in several indexes. Selecting a row opens its evidence in a side panel.

*109 lines · no unit test of its own*

- `sourceOf(r)`
- `sourcePath(customerId, type, name)`
- `groupSources(rows)`
- `CATEGORY`: What an engineer asks first: is it reporting, has it stopped, is a log type missing, or can't OpsX tell.
- `categoryOf(r)`
- Types: `SourceRow`, `SourceType`, `SourceGroup`, `Category`

### [TimeChart.tsx](../../web/src/console/TimeChart.tsx)

One time chart for the whole console: measured points only. A null is a gap, drawn hatched, never zero. `marker` shows when a problem started, so the change before and after it is obvious.

*319 lines · no unit test of its own*

- `TimeChart({ series, limits = [], marker, unit = "", height = 180, labe)`
- Types: `Point`, `Series`, `Limit`

### [Visibility.tsx](../../web/src/console/Visibility.tsx)

What OpsX can and can't judge. Six answers, never merged: a gap in monitoring isn't a failure, and all-green checks aren't proof of complete coverage. Owner API: GET /api/monitoring-states.

*167 lines · no unit test of its own*

- `Visibility({ customerId, compact, })`

### [deck.tsx](../../web/src/console/deck.tsx)

Dashboard building blocks (design "Signal Deck", 2026-11-07). Built on the OpsX colour and font tokens only. Every visual shows measured values; estimates are drawn dashed and say so. Missing values are gaps, never zero.

*121 lines · tests: [deck-size.test.ts](../../web/src/console/deck-size.test.ts)*

- `sizeParts(mib)`: Size of data, from MiB. Split so the number and the unit can be styled apart.
- `size(mib)`
- `sizeOfBytes(b)`: The same from bytes (Splunk's licenser answers in bytes), so a small value never shows as "0.0 GiB".
- `licencePercent(used, quota)`: Share of a licence, with a decimal below 10% so a small use isn't rounded to 0%.
- `Tag({ tone, children, })`
- `Card({ title, label, tag, action, tone, wide, children, className)`: One card. `tone` tints it only when it is the thing to look at (warn/bad).
- `crossingTime(used, estimate, allowance, elapsed)`: The time an estimate passes the allowance, on the same straight line DayCurve draws. Null if it doesn't.
- Types: `DeckTone`

### [ds.tsx](../../web/src/console/ds.tsx)

The OpsX design system: one drawer, one table, one set of view tabs, one way to fold detail. A page chooses what to show. These decide how it behaves, so the same thing works the same way everywhere.

*552 lines · no unit test of its own*

- `Drawer({ title, sub, onClose, actions, children, })`: Drawer: one resource's detail, beside the list that opened it. Esc closes it and focus returns.
- `useView(keys, param)`: View tabs: sections of one page, kept in the address so a link opens the same view.
- `ViewTabs({ label, value, onChange, options, })`
- `Disclosure({ title, note, children, open, })`: Disclosure: technical depth stays one click away and says what it holds.
- `Block({ title, note, actions, children, id, })`: A section: a heading and its content on the page itself. Space separates it, not a box.
- `EmptyState({ title, children, action, })`: Empty, and loading in the shape of what is coming.
- `DataTable({ rows, columns, rowKey, onRow, selected, search, searchLabe)`
- `RankBars({ items, kind, unit = "MiB", })`: Ranked contributors with a bar each, so the biggest is obvious at a glance.
- Types: `Column`, `Filter`

### [ops.tsx](../../web/src/console/ops.tsx)

Operations design system. Three levels: a computed conclusion (Summary, Figures), investigation (Queue, charts, Timeline) and evidence on request (Fold). Every figure and phrase links to the evidence behind it. Charts draw only real points; missing data is shown as missing.

*238 lines · no unit test of its own*

- `Fold({ label, children, open, })`: L3: raw evidence, folded until asked for.
- `Timeline({ items, empty, })`
- `StateText({ tone, children, })`
- `PathDiagram({ path, max = 7 })`: Internet → gateway → routed subnet → security group → instance. Collapses when there are many instances.
- `RelationCanvas({ center, left, right, selected, onSelect })`: A resource in the middle, what it depends on (left) and what is attached to it (right). Click selects.
- Types: `Tone`, `QueueRef`, `QueueItem`, `TimelineItem`, `PathData`, `CanvasNode`

### [ui.tsx](../../web/src/console/ui.tsx)

The console's building blocks. State always has an icon and a word, never colour alone.

*58 lines · no unit test of its own*

- `STATE_WORD`: The one vocabulary for a monitored thing's state. Every page uses these words (live defect 23 Nov: the same Splunk read "Degraded", "Failing" and "Broken" on different pages). Pages never define their own state words.
- `Panel({ title, sub, actions, children, flush, className = "", })`
- `since(iso, now)`
- `sinceAgo(iso, now)`: "3 min ago", or "just now" under a minute.


## hooks



### [use-mobile.ts](../../web/src/hooks/use-mobile.ts)

Whether the window is phone-sized.

*20 lines · no unit test of its own*

- `useIsMobile()`


## lib

Small libraries: class names, recovery-key generation.

### [agekey.ts](../../web/src/lib/agekey.ts)

An age recovery key made in the browser (ADR-0016): X25519, encoded as age-keygen writes it. The private half (AGE-SECRET-KEY-1…) never leaves this page: it is offered as a file download and then forgotten; only the public half (age1…) goes to OpsX. The browser's own X25519 (Web Crypto) is used where it exists, else RFC 7748 in BigInt.

*93 lines · tests: [agekey.test.ts](../../web/src/lib/agekey.test.ts)*

- `x25519Base(k)`: X25519(k, 9): the public key of a private key (RFC 7748 §5, Montgomery ladder).
- `bech32(hrp, data)`
- `ageKeyOf(priv, pub, created)`: The identity (private) and recipient (public) strings of a 32-byte X25519 private key, and the key file's text.
- `generateAgeKey()`: A new recovery key, made here.
- Types: `AgeKey`

### [utils.ts](../../web/src/lib/utils.ts)

Joins class names and lets a later Tailwind class win.

*7 lines · no unit test of its own*

- `cn(inputs)`


## pages

First-generation views that pages in `app/pages` embed (operations, change forms, workflow editor, AWS map).

### [Activity.tsx](../../web/src/pages/Activity.tsx)

Unified Activity Log (docs/automation/operations.md). One question: what happened, who did it, and what can't OpsX see? Owner API: GET /api/activity (+ /facets, /visibility, /verify, /export, /:id). Activity without an approved change is labelled as such, never as "unauthorized".

*415 lines · no unit test of its own*

- `actionLabel(e)`
- `VisibilityStrip({ v, error, lead, })`
- `EventDrawer({ id, onClose, onOpen, })`
- Types: `Ev`, `Visibility`, `Facets`

### [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

AWS Control Center (docs/automation/operations.md, ADR-0010). Owner API: /api/aws/operations. One path for every change: preview (live state, changes, risk, cost, policy) → request → approval if needed → the operator executes with the change role → read-back decides the result → Activity Log.

*1615 lines · no unit test of its own*

- `STATUS_WORD(s)`
- `POWER`: On an instance's page these sit beside its name (app/aws/instance-power.tsx), so the lists leave them out.
- `ManagePanel({ rowId })`
- `RequestDrawer({ target, action, preset, autoPreview, onClose, onCreated, })`: One drawer for every action: inputs come from the catalog's fields, or are given (deployments from a plan).
- `OperationDrawer({ id, onClose, })`
- `OperationsView()`
- `ControlCenterSetup({ accounts, })`
- `NextSteps({ steps, compact })`
- Types: `CatalogAction`, `Catalog`, `OpTarget`, `NextStep`

### [AwsCost.tsx](../../web/src/pages/AwsCost.tsx)

Cost & Budgets (B1): what the account costs, whether a budget is close, and where money may be wasted. Every amount is AWS's own (Cost Explorer, Budgets, Cost Optimization Hub, Free Tier). OpsX adds only comparisons of those numbers and facts from its inventory, labelled as such, and never invents a price.

*503 lines · no unit test of its own*

- `ConnectionCard({ b, reload })`
- `NewBilling({ onDone })`
- Types: `Billing`, `Cost`

### [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx)

AWS Account Intelligence A1: coverage (what OpsX can see), the generated IAM policy, and the Resource Explorer. Owner APIs: /api/aws/collectors, /api/aws/accounts/:id/coverage, /policy, /scope, /api/aws/inventory. Every row here was read from AWS; a permission error is shown as such, never as an empty account.

*1063 lines · no unit test of its own*

- `COV`
- `TYPE_LABEL`
- `typeLabel(t)`
- `ReadGaps({ gaps, what })`: Shown above any list or counter built from discovery: a read without permission (or failed, or not done yet) means that part of the account is unknown. It must never read as "nothing there".
- `CoveragePanel({ account, admin, onChanged, })`
- `ResourceDrawer({ id, onClose, onOpen, })`
- Types: `Collector`, `CoverageRow`, `Denial`, `CovState`, `Coverage`, `AccountLite`, `Gap`, `InvRow`

### [AwsOperations.tsx](../../web/src/pages/AwsOperations.tsx)

AWS Operations, Stage 4a: what exists in the authorized AWS accounts and what AWS itself reports about it. Read-only: OpsX never changes anything in AWS. Every number here was read from AWS by OpsX; nothing is sampled. Owner APIs: /api/aws/accounts, /api/aws/resources, /api/aws/metrics. Design: docs/integrations/aws.md.

*651 lines · no unit test of its own*

- `MOVED`
- `instanceView(r)`: The instance in OpsX's words: AWS's own state and status checks only. Never a statement about Splunk.
- `InstanceCharts({ r, })`
- `AccountsView({ list, reload, })`
- `NewAccount({ onDone })`
- Types: `Account`, `Resource`

### [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx)

Templates & Migration (Cloud Operations Phases 4–5, docs/automation/operations.md). The AWS Backup & Recovery workspace was retired (recovery lives in Recovery, ADR-0016). Owner API: /api/aws/templates. Plans never act by themselves: each step that changes AWS is an operation with its own preview, policy, approval and read-back.

*1002 lines · no unit test of its own*

- `TemplatesWorkspace({ accounts })`

### [AwsRegions.tsx](../../web/src/pages/AwsRegions.tsx)

Global Accounts & Regions: an interactive map of AWS Regions. Owner API: GET /api/aws/regions. Three facts are kept apart for every Region: enabled for the account (ec2:DescribeRegions), monitored by OpsX (its scope), and affected by an AWS Health event. The outline is Natural Earth land (world-atlas); points are each Region's city or country.

*103 lines · no unit test of its own*

- `W`: Shared with the V3 Regions page (app/pages/AwsRegions.tsx).
- `H`
- `px(lon, lat)`
- `landPath()`: Land outline as one SVG path (equirectangular projection).
- Types: `RegionRow`, `RegionsData`

### [AwsResource360.tsx](../../web/src/pages/AwsResource360.tsx)

Resource 360°: one page per AWS resource with everything OpsX knows about it. Owner API: GET /api/aws/resource360/:rowId. Each fact carries its source: read from AWS, OpsX analysis, inferred, or unknown (with the reason and the permission it needs). Nothing is filled in when a read is missing.

*465 lines · no unit test of its own*

- `Src({ s })`: Where a fact comes from, always next to it.
- `Security({ x })`
- Types: `Source`, `Rule`, `R360`

### [AwsResourceWorkspace.tsx](../../web/src/pages/AwsResourceWorkspace.tsx)

Resource 360° workspace (redesign §11, concept A + B's canvas). The resource in the middle of what it depends on and what is attached to it, all from AWS relationships (dashed = an OpsX link). Selecting a component shows it in the inspector with its own actions. Health is drawn as real charts over the global time window. Actions follow the catalog and the policy; an instance's start, stop and reboot are in the page header. This is the page's canvas view.

*801 lines · no unit test of its own*

- `ResourceWorkspace({ x })`

### [AwsSecurity.tsx](../../web/src/pages/AwsSecurity.tsx)

Security & IAM (B2): which identities, policies and controls exist, what is configured as exposed, and what AWS's own security services found. Every indicator names the AWS configuration it comes from and what it doesn't prove. OpsX never claims an identity's effective access from one policy.

*825 lines · no unit test of its own*

- `SOURCES`
- `EXPOSURE_INPUTS`: What each headline number is built from. A number is shown only for what was read: with no readable input it says "Unknown", and with some inputs missing it says so next to the number.
- `FINDING_INPUTS`
- `VIEW_INPUTS`
- `sourceState(x, id)`
- `readable(s)`
- `inputs(x, ids)`: Readable inputs, inputs OpsX is blind to (no permission, failed, never read) and services that aren't on.
- `Findings({ x, onOpen })`
- `Identities({ x, onOpen })`
- `Logging({ x, onOpen })`
- `NetworkAccess({ x, onOpen, })`: Every security group: who can reach it (its inbound rules) and what uses it. Rules are configuration, not traffic.
- Types: `Data`, `Cov`

### [AwsTopology.tsx](../../web/src/pages/AwsTopology.tsx)

Architecture & Topology (A2): the AWS architecture diagram, generated from what OpsX discovered. Nothing here is drawn by hand: every box and line is a resource or relationship read from AWS, and clicking it shows the evidence. People may move resources inside their box (saved per view); discovery still decides what exists.

*858 lines · no unit test of its own*

- `AwsTopologyView({ accounts })`

### [Baseline.tsx](../../web/src/pages/Baseline.tsx)

Customer › Baseline. Primary question: "What do we expect for this customer, and is it met?" Owner API: GET /api/customers/:id/baseline

*14 lines · no unit test of its own*

- `ago(value)`

### [ChangeDecide.tsx](../../web/src/pages/ChangeDecide.tsx)

The decision page an approval email opens. One question: do you approve this change? Reaching it needed a full OpsX sign-in; the server also checks the link was sent to you, is unused, unexpired and for the current version. The decision runs through the same code as the change page.

*229 lines · no unit test of its own*

- `ChangeDecide()`

### [ChangeDetail.tsx](../../web/src/pages/ChangeDetail.tsx)

Change Management › one change. One question: what is this change, where does it stand, and what happens next? Top: the decision or next step for the person looking; then the proposal; then resources, muting, the record of the work and the full timeline. API: GET /api/changes/:id, POST /api/changes/:id/<action>, /comment.

*777 lines · no unit test of its own*

- `ChangeDetail()`

### [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

Evidence on a change. Optional. Each item is frozen when attached and says when it was collected, which period it covers and what OpsX observed then. API: /api/changes/:id/evidence[...].

*847 lines · no unit test of its own*

- `ChangeEvidence({ changeId, canAdd, meId, lead, title = "Evidence", })`

### [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx)

Change Management › New change request / edit (C2). One job: describe a change well enough for a manager to decide. Sections in the order of the process: what and why → where → evidence (current or past) → impact and risk → when (and alerts) → how → approval & notifications (who decides, who is told, from which mailbox, preview). Resources come from what OpsX knows. Evidence attaches to the saved draft, so a new request is saved as a draft first. Submitting checks what is missing, then sends the emails if chosen. API.

*955 lines · no unit test of its own*

- `ChangeForm()`

### [ChangeManagement.tsx](../../web/src/pages/ChangeManagement.tsx)

Change Management (docs/automation/change-management.md). Three list sections, one question each: Pending approvals — what waits for a decision (and my drafts / returned requests)? Approved & scheduled — what is approved, when is it done, what waits to be implemented or verified? Change history — what was changed, by whom, decided by whom, with what result? (searchable) Owner API: GET /api/changes (?q, ?status). One change: /changes/:id.

*104 lines · no unit test of its own*

- `Retention({ admin })`: Retention (C6) and OpsX's address for email links (C5). Everyone sees them; admins change them.

### [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

Approval & Notifications: who decides, who is told, which mailbox sends, a preview of the exact emails, and what each send returned. Notified people only read the request; approving stays with OpsX SOC leads and admins signed in to OpsX. API: /api/changes/channels/senders, PUT /api/changes/:id/recipients, POST /api/changes/:id/send/preview|now, GET /api/changes/:id/messages.

*472 lines · no unit test of its own*

- `split(v)`
- `recipientsBody(r)`
- `useSenders()`
- `RecipientsEditor({ value, onChange, approvers, senders, lockApprover = false,)`: The editable part, used in the request form and on a submitted request.
- `EmailPreview({ p, changeId, stamp, })`: The emails exactly as they will be sent, in a sandboxed frame (no scripts, no navigation).
- `DeliveryLog({ changeId, reload, })`: What OpsX sent for a change and what each mail service answered.
- `ApprovalNotifications({ c, canSend, })`: On a submitted request: recipients (editable while it waits), preview, send, and the delivery log.
- Types: `Sender`, `Approver`, `Recipients`, `Preview`

### [ChangeShared.tsx](../../web/src/pages/ChangeShared.tsx)

Change Management shared parts (docs/automation/change-management.md): tabs, types, status words and the lifecycle track.

*175 lines · no unit test of its own*

- `ref(n)`
- `STATUS_TONE`
- `StatusTag({ s, label })`
- `RISK_TONE`
- `KIND_WORD`
- `fmt(iso)`
- `windowText(a, b)`
- `Track({ s, verified = s === "verified", })`: `verified`: whether OpsX actually verified it; a change closed without that never shows Verified as done.
- Types: `Status`, `Target`, `ChangeRow`

### [Connections.tsx](../../web/src/pages/Connections.tsx)

The form that adds or edits a technical connection and shows the Connection Doctor's answer.

*504 lines · no unit test of its own*

- `NewConnection({ customers, onDone, initial, onCancel, })`
- Types: `EditableConnection`

### [Coverage.tsx](../../web/src/pages/Coverage.tsx)

Monitoring coverage. Primary question: "What can we verify right now?" Condition and evidence are two separate answers. Owner API: GET /api/coverage.

*170 lines · no unit test of its own*

- `Coverage()`

### [Environments.tsx](../../web/src/pages/Environments.tsx)

Splunk Operations · Environments. Primary question: "Is each customer's Splunk reachable and working?" Lost access is "Integration unavailable", never "Splunk down": OpsX can only say what it can read.

*20 lines · no unit test of its own*

- Types: `Env`

### [Investigation.tsx](../../web/src/pages/Investigation.tsx)

The read-only playbook OpsX ran for an issue: its steps and a plain conclusion.

*34 lines · no unit test of its own*

- Types: `InvestigationData`

### [IssueWhy.tsx](../../web/src/pages/IssueWhy.tsx)

Issues · Why? Primary question: "Why is this not Healthy, what did OpsX already check, and what next?" Owner APIs: GET /api/issues/:id, GET /api/issues/:id/volume. Same page for every kind of finding.

*83 lines · no unit test of its own*

- Types: `IssueData`

### [Known.tsx](../../web/src/pages/Known.tsx)

R3 Known Problem Matching: "Seen before" (past verified situations with a confirmed cause) and the confirmed-cause form (whose side, which cause, what was done). SOC engineering owns what reaches us and our side; the customer owns its devices. Owner APIs: situation analysis (seenBefore), POST /api/situations/:id/cause.

*32 lines · no unit test of its own*

- `SIDE_LABEL`
- Types: `CauseSide`, `CauseOption`, `KnownMatch`, `SeenBeforeData`

### [Kpis.tsx](../../web/src/pages/Kpis.tsx)

Reports · KPIs. Primary question: "How fast do we detect, take and fix problems, and how much visibility did customers lose?" Owner API: GET /api/kpis?customerId=&month=YYYY-MM. OpsX's own records only; a finished month is a frozen snapshot. Months are UTC.

*448 lines · no unit test of its own*

- `dur(min)`
- `KpiSummary({ k })`: The KPI lines a monthly report shows (also used by the service report).
- `Kpis()`
- Types: `Kpis`

### [LevelEditor.tsx](../../web/src/pages/LevelEditor.tsx)

Telemetry · Sources · Edit level. Any engineer changes how long a source may be silent (its reporting level), with a reason; every change is a new version kept with who, when and why. Owner APIs: POST /api/baseline/:id/level, GET /api/baseline/:id/history.

*35 lines · no unit test of its own*

- `LEVELS`
- `levelLabel(k)`

### [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

Email accounts. My account: add your own mailbox, used only when you send change emails: with an app password (Gmail, Microsoft 365 or another SMTP server; no admin step), or by OAuth when an admin set up the sign-in app. Settings › Email sign-in: the OAuth app for each provider. The provider sends the browser back to /account/mail/callback, which finishes the sign-in with the signed-in OpsX session. API: GET /api/account/mail, POST /api/account/mail/password, /:provider/start, /finish, /:id/remove; /api/admin/mail-apps.

*679 lines · no unit test of its own*

- `MailAccountsCard({ canSend })`
- `MailCallback()`: Where Google / Microsoft send the browser back. Finishes once (React StrictMode runs effects twice in dev).
- `MailApps()`: Settings › Email sign-in: one OAuth app per provider. The secret is sealed; it is never shown again.

### [Pending.tsx](../../web/src/pages/Pending.tsx)

Every area has its own page now; any other path is not found.

*18 lines · no unit test of its own*

- `Pending()`

### [Reports.tsx](../../web/src/pages/Reports.tsx)

Reports. Primary question: "What did we deliver to this customer on this day, and what proves it?" Owner API: GET /api/reports/daily?customerId=&day=

*610 lines · no unit test of its own*

- `DailyReport({ customer })`
- `downloadCsv(name, rows)`
- `Doc({ kicker, title, sub, csv, children, footer, })`
- `HostDoc()`
- `EvidenceDoc({ id })`
- `CATALOG`
- `IngestionDoc()`: Ingestion over a period, as a report: one row per day and allowance. The live analysis stays in Ingestion & Licensing.
- `AwsDoc()`: AWS accounts over a period. Every number is an AWS read (or a count of them); what OpsX couldn't read is listed first, so a short list is never mistaken for a complete account.
- Types: `Customer`, `GapCustomer`, `ReportKey`

### [ServersAccess.tsx](../../web/src/pages/ServersAccess.tsx)

Workflow Studio › Servers & access (U3). One question: which servers can workflows run commands on, and through which execution connection? Reaching a server is not permission to run anything: what may run is decided per command (allow-list, actions, roles). Data comes only from /api/servers and /api/execution-bindings.

*73 lines · no unit test of its own*

- `PolicyControl({ minRole, needsApproval, canEdit, path, onDone, })`

### [Situations.tsx](../../web/src/pages/Situations.tsx)

Issues · Situations. Primary question: "Which problems share one cause, and who is handling them?" Owner API: GET /api/situations (grouped by the worker; one situation = one probable root cause). Details on /issues/situations/:id (SituationDetail.tsx). Acknowledged ≠ recovered.

*91 lines · tests: [problems.test.ts](../../web/src/app/problems.test.ts)*

- `ref(id)`
- `who(s)`
- `LEVEL_LABEL`
- Types: `ChainLink`, `Analysis`, `Situation`

### [Topology.tsx](../../web/src/pages/Topology.tsx)

Topology & Dependencies: how monitored environments are built and connected. All views use the one graph from /api/topology, so the workspace, customer views and investigations can never disagree.

*175 lines · no unit test of its own*

- `toCanvas(n, mark)`
- `useCustomer()`: The customer a view is about: the link, then the global scope, then the only customer there is.
- `linkLabels(links, v, nodes)`: `nodes` (optional) lets a source → Splunk hop carry its delivery state, taken from the source's own checks.
- `useDraft(view, nodes, graph, fleet, reload, links)`
- `CLASS_WORD`
- `impactDrawing(graph, start, entries)`: Hosts and log types can run to thousands, so unless they have a confirmed problem they fold into one count per class.

### [Why.tsx](../../web/src/pages/Why.tsx)

What makes up today's usage for an allowance (licence page every day, and the issue page), compared with the same time yesterday, and when it arrived. All values are measured from Splunk's licence usage log — nothing is projected.

*156 lines · no unit test of its own*

- `UsageWhyView({ why, approvedMib, timeZone, })`
- `WhyDetails({ detail, })`: Detail as stored with a result or issue; shows nothing when there is no investigation.
- Types: `UsageWhy`

### [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)

Workflow Studio parts: shared types, the canvas node, the target editor, the run dialog and the run history. Everything shown comes from the Workflow Studio API; no result is drawn that a run didn't produce.

*1155 lines · no unit test of its own*

- `entryId(n)`: One palette entry: a node type, or one operation of an approved integration package.
- `metaOf(catalog, node)`
- `CLASS_WORD`
- `MODE_WORD`
- `runTone(s)`
- `RUN_WORD`
- `stepTone(s)`
- `summaryOf(n)`: One-line summary of a node's settings, shown on the canvas.
- `NodeView`
- `TargetEditor({ spec, onChange, catalog, allowInput = true, })`: Choosing targets: one, many, all, a customer's, a filter, or "ask at run time". Shows what really matches.
- `RunDialog({ mode, def, catalog, onClose, onStarted, workflowId, })`: Run now / Test run / Dry run, with this-run-only target and parameter overrides.
- `RunsPanel({ workflowId, runId, onRun, target, onTarget, reloadKey, })`: The run history: every run, then one run's targets, then one target's steps with output, evidence and errors.
- Types: `Field`, `CatalogNode`, `Catalog`, `WfNode`, `TargetSpec`, `Param`, `Definition`, `Step`, `RunRow`, `RunDetail`, `RFData`, `RFNode`

### [WorkflowStudio.tsx](../../web/src/pages/WorkflowStudio.tsx)

Workflow Studio: build a workflow visually, choose its targets, save, test and run it, and read the real results. Owner APIs: /api/workflows, /api/workflows/catalog, /api/workflow-runs. Design: docs/automation/workflow-studio.md.

*1280 lines · no unit test of its own*

- `Editor({ id, catalog, onSaved, })`
- Types: `ListItem`

### [awsLayout.ts](../../web/src/pages/awsLayout.ts)

Layout for the AWS architecture diagram: deterministic, the way AWS diagrams are drawn. Account → Region → VPC → Availability Zone columns → subnets (public first) with their resources; gateways on the VPC edge, load balancers across the AZs, VPC-wide resources in a lane, services outside any VPC at the bottom. Pure: positions only; what is drawn comes from the topology API. A person's saved positions move resource nodes inside their own box.

*527 lines · tests: [awsLayout.test.ts](../../web/src/pages/awsLayout.test.ts)*

- `RES_W`
- `RES_H`
- `layoutTopology(t, opts)`
- `sides(s, t)`: Which sides an edge should leave and enter, from where the two boxes are.
- `ICON`
- `iconFor(n, dark)`
- `GROUP_ICON`
- Types: `Tone`, `TNode`, `TSubnet`, `TVpc`, `TRegion`, `TEdge`, `TopologyData`, `GroupKind`, `LNode`, `Layout`, `View`

### [awsRegions.ts](../../web/src/pages/awsRegions.ts)

Where each AWS Region is, for the map only: the Region's city or country as AWS names it, with approximate coordinates. Reference geography, not operational data. A Region missing here is listed without a map point.

*45 lines · no unit test of its own*

- `REGION_PLACE`


## topology

Diagram model, layout (ELK) and canvas.

### [Canvas.tsx](../../web/src/topology/Canvas.tsx)

How OpsX knows a link exists, in words for the hover card. A link never carries a health of its own; a source → Splunk hop carries a delivery state only because the source's silence check measures it.

*590 lines · no unit test of its own*

- `Canvas({ nodes, links, positions, selected, onSelect, onMove, heigh)`
- Types: `CanvasNode`, `CanvasLink`

### [NodePanel.tsx](../../web/src/topology/NodePanel.tsx)

Who may edit the map.

*8 lines · no unit test of its own*

- `useCanEdit()`

### [elk.ts](../../web/src/topology/elk.ts)

ELK positions for a read-only map, with `fallback` until (or if) the layout isn't available.

*68 lines · tests: [elk.test.ts](../../web/src/topology/elk.test.ts)*

- `useElk(nodes, links, fallback)`
- `elkLayout(nodes, links)`
- Types: `LayoutNode`, `LayoutLink`

### [model.ts](../../web/src/topology/model.ts)

Client side of the one topology model. Owner APIs: GET /api/topology/fleet, /topology/customers/:id and /topology/customers/:id/impact. Pages never build their own resource lists.

*440 lines · tests: [model.test.ts](../../web/src/app/report/model.test.ts), [elk.test.ts](../../web/src/topology/elk.test.ts), [model.test.ts](../../web/src/topology/model.test.ts)*

- `loadVocabulary()`
- `KIND_LABEL`
- `EVIDENCE_LABEL`
- `relationLabel(v, relation)`
- `NODE_W`
- `NODE_H`
- `autoLayout(nodes, fleet, flow)`
- `placed(nodes, layout, fleet)`
- `matches(n, term)`
- `inTrouble(n)`
- `worstState(members)`: A folded group's state is the worst of its members: Broken, then Degraded, then Unknown. Healthy only when every member has a Healthy result; a member with no result at all makes it "not checked" (null), never Healthy.
- `hopState(relation, from)`
- `HOP_WORD`
- `EXPAND_MAX`
- `architectureView(graph, expanded)`: One customer's architecture, readable at any size. Hosts fold into one box per index unless they have a problem or a person linked them, so a customer with thousands of hosts still draws. Log types live in Relationships.
- `LOGICAL`
- `flowView(graph, open)`: Telemetry flow: which sources' logs are stored where. A logical view of the data, not a network path. Hosts fold into one box per index until the engineer opens that index.
- Types: `Evidence`, `TopoCheck`, `TopoNode`, `TopoLink`, `Graph`, `Vocabulary`, `ImpactEntry`, `Point`, `View`, `HopState`
