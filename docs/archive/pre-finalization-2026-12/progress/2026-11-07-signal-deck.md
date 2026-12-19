# 2026-11-07 — "Signal Deck" dashboards

The previous pass removed noise but left pages empty. The user approved a design canvas (Overview, Customer detail,
Ingestion & Licensing, design language) and asked to build it with the existing OpsX colours.

## What changed
- `web/src/console/deck.tsx` (new) + "Signal Deck" block at the end of `console/console.css`: Card, Tag, Value,
  Segments, Meter, Legend, Runway (used / estimate / allowance / Splunk licence), DailyBars (30 days + today's estimate),
  DayCurve (today's running total by hour + estimate to midnight), HealthStrip (30 days), Avatar, More. OpsX tokens only
  (`--card`, `--primary`, `--ok/--warn/--bad`, `--font`, `--mono`), light and dark.
- Overview: state tag + headline, problems as cards (only when open), four area cards (telemetry visibility, Splunk
  health, ingestion today, open problems + verified recoveries), ingestion risk panel (shown even with no issue open),
  customer cards (table above 8), recent activity, Splunk environments with CPU / memory / fullest disk.
- Customers: cards with a Cards / Table toggle (table by default above 8) and a count per state.
- Customer detail: identity band; Overview tab is a dashboard (answers strip, data path, ingestion runway, 30-day check
  health, Splunk servers, needs attention / calm state, recent activity). Check list stays in disclosures.
- Ingestion & Licensing: one allowance in focus (worst first) — runway, how the estimate is made, 30-day bars,
  compared with usual, hour-by-hour curve, top contributors (sourcetype / host). Other allowances in a table that
  changes the focus. Full analysis drawer and licence capacity kept.

## Data
No new API. Sources: `/console/overview`, `/monitoring-states`, `/situations`, `/ingestion/fleet`,
`/telemetry/licence` (hours and contributors, live from Splunk), `/customers/:id/profile`. The crossing time is the
straight estimate line, labelled "≈". Dashes mean no fresh reading.

## Checked
Throwaway stack (test data), 1440 / 1024 / 390 px, dark and light: no horizontal scroll, no page errors. Web tests
13/13, build OK. Not checked on real Splunk. Hour-by-hour and contributors show an explanation when Splunk can't be read.

## Next
Apply the same language to Telemetry, Splunk Operations, Issues, Topology, Reports, AWS.

## Refinement steps 1–2 (approved plan, 2026-11-07)
1. **Customer cards**: worst problem in one line, checks bar (pass / failing / no evidence), four areas each with its
   own state (Telemetry, Splunk health, Splunk servers, open problems), ingestion meter, 30-day strip, last evidence and
   an **Open customer** button. Search, condition filter and sort apply to cards and table. AWS is not on the card
   (not monitored yet; it never affects the overall state).
2. **Customer tabs as summaries**:
   - Telemetry: six cards (Source reporting, Expected log types, Reporting history, Volume & quality, Delivery
     verification, Blind spots), each read from that view's own API, each with a button to the full view.
   - Ingestion: the allowance runway, 30 days and top contributors, with **View full ingestion analysis**.
   - Splunk: environment band (application health and the server under it judged separately), server performance,
     internal diagnostics (24 h, plain meaning first), scheduled searches, forwarders, recent warnings.
   - A link with `?customer=<id>` now opens any page scoped to that customer.

Checked on a throwaway stack connected to a temporary local Splunk with generated test events (4 hosts, 8 log types,
one log type deliberately stopped): OpsX opened the real problem, and Splunk's own IOWait warning showed in plain
words. Not yet checked against the AWS Splunk lab.

## Refinement step 3: source cards and Source Detail
- A **source** is a host, an index or a sourcetype of one customer. Its identity is `customer + type + name`, never one
  expectation: a host gathers its host check, every expected log type and its forwarder check.
- **Telemetry › Sources** shows one card per source (Cards / Table, table by default above 150 checks), grouped by
  condition, customer, index or source type. Host cards count expected / arriving / not arriving log types; index and
  sourcetype cards count their own checks. Each has a 12-hour strip and **View source details**.
- **Source detail** (`/telemetry/source/:customerId/:type/:name`) with tabs Overview, Log types (hosts), Reporting
  history, Volume & quality, Delivery, Issues & evidence, Related. One new read-only API,
  `GET /api/telemetry/sources/:customerId/:type/:name`: stored results only plus one cached, bounded volume search.
- **Verify delivery** on the Delivery tab reuses `POST /api/delivery` (role-checked, at most 31 days, only sources
  discovery saw) and lists earlier verifications of the source.
- History wording says what OpsX observed: "no logs reached Splunk", not "the device was down".

Checked on the temporary local Splunk: a host with a stopped log type reads "The host still sends logs, but
access_combined has stopped arriving. Visibility is partial."; a real delivery check returned Partial with its gap.

## Refinement steps 4–6 (one pass)
- **Matrix**: sized to its data (no stretching), sticky host column and headers, host names open Source detail,
  per-host "N missing", inspector beside the grid (cell evidence, column across hosts), a key that explains every
  square. Distinct looks: not reporting (red ✕), health log stopped (amber ✕), can't evaluate (hatched ?), approved
  with no result (dashed –), waiting for approval (dashed •), seen not expected (dotted ·), blank = not sent.
- **Reporting history**: summary row (interruptions, sources affected, longest gap, can't evaluate, % of periods
  checked), one sentence per episode in what OpsX observed ("OpsX saw no … logs reach Splunk from … until …"), calm
  summary when nothing broke, hatched = no check result, links to each source.
- **Volume & quality**: summary row, plain sentence per check, bars coloured by meaning (below the alarm floor red,
  above double amber with "no alarm"), median and p95 delay against the allowed line, timestamp / line-breaking /
  old / future counts. Missing hours stay gaps.
- **Splunk Operations**: environment cards (application vs server judged apart, CPU / memory / disk meters,
  scheduler, newest warnings in plain words, last read) with filter and search; the environment page has Overview
  (the same summary as the customer Splunk tab), Performance and Health & queues.
- **Issues**: cards with probable cause marked "not confirmed" (or "confirmed by an engineer"), possible impact,
  recovery-check progress and an Investigate button; calm empty state with recovering / resolved counts and median
  time to verified recovery, plus a pointer to Blind Spots.
- **Ingestion › All customers**: a comparison list (runway, %, estimate, crossing time, 30 days) instead of one
  customer's full analysis; the full view opens per customer.
- **Topology**: host / index / log type / forwarder nodes open their Source detail.
- **Reports**: one grid of report cards with a Build report button.
- Platform-wide: every "Details →" text link is a button; status tags explain Healthy / Degraded / Broken / Unknown on
  hover.

Checked on the temporary local Splunk. The comparison list needs two or more allowances, so it wasn't visible with
the single test customer.
