---
name: opsx-senior-soc-vision
description: "User wants me to think as a senior SOC engineer at Beyon Cyber who built OpsX to replace manual work; proposed trophy roadmap (blind spots, data path trace, morning brief, predictions, evidence lookup, impact page)"
metadata:
  node_type: memory
  type: project
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-10-30T15:49:43.849Z
---

On 2026-10-30 the user asked me to act as a senior SOC engineer at Beyon Cyber who faced the manual work (morning checks of each customer Splunk, silent log loss found days late, hour-long customer questions, slow incident triage, manual reports) and built OpsX to do it — aiming for "trophy-worthy" work.

Core promise I proposed: every 5 min OpsX proves each customer still has the visibility they pay for; when not, it says why, who is affected, and proves it.

Proposed order (awaiting user's pick):
1. Blind-spot detection (volume drop vs hour-of-week normal, indexing delay, timestamp/parsing errors, forwarder missing) + data path trace (forwarder → network → input → queues → indexing → licence: where it stopped).
2. Morning brief (screen + Slack) + predictions (licence pace, disk full, cert expiry, retention).
3. Evidence lookup ("did we receive X between T1–T2", exportable proof) + Impact page (measured detection/explanation times, verified recoveries).
4. Then packages-driven setup, decisions (HTTPS, email approval, SSM), polish, user-type features last.

**Why:** the user wants vision and initiative, not only literal requests. **How to apply:** frame proposals from that SOC engineer's pain; keep read-only, real data, push only on OK. Related: [[opsx-feedback-2026-10-29]], [[opsx-product-spec-sources]].

**Naming (2026-11-01):**
- The detective words (case, inspector, victim, suspect, alibi) were only for explaining; the platform uses professional terms.
- Situation (correlated issues) with correlation & RCA, probable root cause, causal chain, affected customers (Confirmed / Potentially affected), projected impact / at risk, ruled-out causes, correlated change, Confirmed / Probable / Possible / Unrelated, visibility gaps, data pipeline analysis, forecasts, shift brief, log delivery verification, Assurance KPIs (MTTD / MTTI / MTTR).
- Avoid "Incident" (means a security incident in a SOC).
- Integrated plan M1 Evidence → M2 Situations correlation → M3 Forecasts + shift brief → M4 Log delivery verification + Assurance KPIs → M5 Packages drive setup and thresholds → M6 Decisions (HTTPS, email, SSM).
