# OpsX usability review (2026-11-07)

Measured on a throwaway test stack with test data, at 1440 × 900, before and after the redesign. Test data has few rows, so
these numbers show page structure, not real load. Nothing has been measured on real data yet.

## Design direction

OpsX is an Operate surface: people complete tasks, so familiar patterns win and the look stays out of the way. Brand stays
(Beyon teal, Kanit, Titillium). The change is in structure.

| Principle | Where it came from | What changed in OpsX |
|---|---|---|
| One question per screen, answered by the largest thing | `design-taste-frontend` app screens | Each title is the answer: "3 problems need you", "2 of 2 can't be checked now" |
| KPIs are type, not tiles, and nothing appears twice | App screens, `impeccable` distill | Overview's five tiles and Issues' four removed. Their counts live in the title or the filter |
| Separate with space and one tone step | App screens, `impeccable` quieter | Borders removed from panels. Lines only inside tables. Nested boxes gone |
| Progressive disclosure | `impeccable` distill | `Disclosure`, `ViewTabs` and `Drawer` hold depth. Every old panel is still reachable |
| Colour only on status, data and one action | App screens | Healthy cells have no fill, so problems stand out. Active nav and tabs are neutral |
| One primary action | `impeccable` operate | Investigation's four header buttons moved to one menu. "What to check next" is the visible action |
| Motion explains a change | `emil-design-eng` | Drawer slides in 220 ms with an ease-out curve. Buttons press at 0.97. Nothing animates on page load |
| Words of the trade | `impeccable` clarify | "Late", "Not reporting", "Waiting for your decision", "Expected interval" |
| Teach through structure | `impeccable` onboard | Numbered first-run steps. Three dismissible hints only: source approval, investigation, topology editing |

## Page weight

| Page | Height, px | Words | Controls |
|---|---|---|---|
| Overview | 1471 → 609 | 525 → 241 | 43 → 26 |
| Issues | 639 → 550 | 156 → 136 | 12 → 12 |
| Investigation, first view | 2927 → 797 | 711 → 188 | 28 → 14 |
| Customers | 364 → 350 | 54 → 53 | 4 → 4 |
| Customer workspace | 1552 → 613 | 320 → 104 | 19 → 17 |
| Telemetry | 1167 → 569 | 260 → 115 | 15 → 15 |
| Ingestion | 659 → 353 | 174 → 59 | 2 → 6 |
| Splunk Operations | 1489 → 363 | 439 → 99 | 13 → 13 |
| Server Performance | 667 → 688 | 154 → 152 | 5 → 5 |
| Fleet Topology | 923 → 877 | 164 → 71 | 8 → 8 |
| Customer Architecture | 932 → 965 | 168 → 98 | 10 → 13 |
| Reports | 1382 → 435 | 553 → 84 | 14 → 8 |
| AWS | 712 → 672 | 135 → 135 | 0 → 0 |

Investigation height counts the first step only. The other steps are one click away. Architecture is taller because the canvas
now fills the screen, and it gained the Impact switch and Add controls. Ingestion gained controls for search and row selection.
Server Performance, AWS and the single-alarm page were restyled only, not restructured.

## Engineer tasks

Each task starts on Overview. "After" was run in a real browser with clicks counted. "Before" was counted by following the
old pages.

| Task | Before | After | What improved | Next action obvious? |
|---|---|---|---|---|
| Find a customer with a reporting problem | 1 click | 1 click | Customer named in the first problem row, no tiles to read first | Yes |
| Find a host that lost a log type | 1 click, then read a 2927 px page | 1 click, 797 px | Host, log type, cause and next check are on one screen | Yes |
| Investigate an ingestion allowance issue | 3 clicks, across two pages | 2 clicks, no page change | Trend and contributors open in a drawer beside the list | Yes |
| Check Splunk server health | 2 clicks | 2 clicks | Same path. The list is 1126 px shorter, details folded | Yes |
| Locate an affected resource in Topology | 1 click, then scroll past 1400 px | 2 clicks, no scrolling | Confirmed and possible impact are their own step | Yes |
| Generate a host-not-reporting report | 2 clicks, after scanning 16 entries | 3 clicks, or 2 with a customer already chosen | One more click, but you choose a report type, then a customer | Yes |

**No task needs knowledge of OpsX's architecture.** Clicks barely dropped overall, and one went up by one. The gain is less
reading and scrolling, and no repeated information. Whether that is faster for real engineers is still untested: nobody has
used this with a stopwatch.

## Not done

- The single-alarm page, Server Performance, Setup pages and AWS plan screens use the new look, not a new structure.
- Tables with many rows were not tested at real volume.
- Printing an investigation shows every step, but that wasn't checked on paper.
- Keyboard use was built in (tabs, table rows, drawer, canvas nodes) but only spot-checked, and no screen reader was tried.
- Contrast was judged by eye, not measured with a tool.

## Second pass: meaning first (2026-11-07)

Requested: show meaning before raw information, give each capability one home, keep essential evidence visible, and
pick the visual by the question.

| Area | Change |
|---|---|
| Wording | Splunk health messages get a plain sentence first ("Splunk reported a storage I/O performance warning"). "Cannot stop data arriving" became "no effect on data arriving shown". "Ruled out" became "Not observed", in the app, Slack messages and investigations |
| Investigation | Short view names, each with its question. Understand shows four areas: what happened, what supports it, what remains unknown, what to check next. Findings are cards with a result word and their full evidence. Only the query folds |
| Recovery | Stage meanings shown. "N of M consecutive healthy checks. K more needed." Verified is said to mean monitoring recovered, not that the cause is gone. Before and after now shows the checks that verified recovery, so it can't disagree with the verdict |
| Telemetry | Sources open with four counted cards that are also the filter. Matrix: focus cards, index and role filters, column details, blank kept apart from not expected, a detail drawer. History opens with one sentence per interruption, with start, recovery and duration, read from raw results. Volume is bars per hour against the normal range. Blind Spots explains the term, groups by cause, and gives the fix for each |
| Ingestion | Cards with an action sentence for a small fleet, a table for a large one. Contributors are ranked bars, labelled as hosts or sourcetypes. Capacity warnings are sentences with estimate, confidence and why |
| Splunk Operations | Environment cards with meaning, connection, Splunk health, CPU, memory and disk. A table for large fleets. Each server page holds its own health detail |
| Topology | Views named for their question. New Telemetry Flow (logical, not a network path). Links seen in data but not recorded are dotted and labelled "logs arrive in" |
| Reports | A catalog of cards. Customer and period are chosen in one bar. The ingestion report is a period report, no longer the live page. Investigation evidence can be picked from the report list |
| Duplication | See `INFORMATION_ARCHITECTURE.md`. Seven duplicates removed |

Tasks after this pass, in a browser on test data: all six completed with every expected element seen. Clicks: 1, 1, 2, 2,
2, 3. The server page took 33 seconds on the test stack because its Splunk is unreachable. It now makes its two live reads
in parallel.

Still not done: real-data validation, structured redesign of Splunk Diagnostics, Scheduled Searches and AWS screens,
matrix grouping (filtering only), contributors by index, and measured contrast.
