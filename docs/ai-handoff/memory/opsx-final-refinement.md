---
name: opsx-final-refinement
description: Approved 2026-11-07 six-step UI refinement plan on rebuild/v2 (customer cards → customer tabs → source cards+detail → matrix/history/volume → Splunk Ops → polish); push after each step authorized
metadata:
  node_type: memory
  type: project
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-07T13:30:42.275Z
---

All 6 steps pushed 2026-11-07 (9673051, 2ae2419, 44bea6c); AWS lab validation still pending. Plan approved 2026-11-07 (not a redesign; keep Signal Deck look, see [[opsx-signal-deck]]). Steps, push to rebuild/v2 after each with screenshots + test results:
1. Customer cards (sample-card density, Open customer button, table search/filter/sort).
2. Customer tabs: Telemetry 6 cards (Sources, Log types, History, Volume, **Delivery**, Blind spots), Ingestion summary + button, Splunk dashboard.
3. Source cards + Source Detail — a source = host/index/logtype aggregating ALL its expectations, NOT one expectation id.
4. Matrix (no artificial stretch, 4 distinct states), History (say what OpsX observed; no logs ≠ device down), Volume.
5. Splunk Ops env cards + per-env detail; app health vs server health separate.
6. Topology/Issues/Reports polish, plain-language first sentences.

**Why/rules:** infrastructure = monitored Splunk servers only; AWS shows "Not connected", never affects health. Verify Delivery = manual, read-only, bounded search, show past results. Local test is not target validation — AWS Splunk lab validation still needed.
