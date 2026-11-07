---
name: opsx-signal-deck
description: "User approved the \"Signal Deck\" canvas design (2026-11-07); build it in React with OpsX's own colours, then roll out to all workspaces"
metadata:
  node_type: memory
  type: project
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-07T11:07:35.555Z
---

On 2026-11-07 the user rejected the "empty" minimal redesign and approved the design canvas
(https://claude.ai/artifact/WZ5PJoN7LTYr4dLBfcGETe): balanced dashboards, area cards, ingestion risk panel even with no
issue open, customer cards (table above 8), runway / 30-day bars / hour curve for ingestion. Keep OpsX colours and fonts
(navy, teal --primary, Titillium/Kanit, Geist Mono), not the canvas palette.

**Why:** "Removing information is not the same as improving UI/UX"; healthy must look calm but informative.
**How to apply:** reuse `web/src/console/deck.tsx` + the Signal Deck block in `console.css` for every workspace; real
data only, estimates dashed and labelled. Overview, Customers, Customer detail, Ingestion built first (pushed ab85ab3 on rebuild/v2
2026-11-07); Telemetry, Splunk Ops, Issues, Topology, Reports, AWS next. Related: [[opsx-ux-redesign]].
