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
