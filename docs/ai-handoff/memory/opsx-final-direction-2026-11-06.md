---
name: opsx-final-direction-2026-11-06
description: Final OpsX direction: validate the one Splunk first; agreements and standalone KPIs retired; each customer has a dedicated Splunk; decide architecture only from findings
metadata:
  type: project
---
Agreed 2026-11-06. OpsX is a SOC Engineering monitoring and assurance platform for each customer's **dedicated** Splunk (not one shared Splunk).

- Retire customer agreements, contract approvals, commercial catalogs and the standalone KPI page. KPIs live in Reports. Keep technical monitoring baselines.
- Preserve depth: charts, diagnostics, history, investigations. Simplify the engineer's work, not capability.
- Five states: discovered not approved; approved not configured or no working check; configured not reporting; cannot be evaluated; reporting with fresh evidence.
- No new tables or systems unless they solve a proven problem. Reuse first.
- Current step: validation on the connected Splunk (docs/runbooks/validation-single-splunk.md). AWS and code changes need approval. Then report findings and the minimum changes. My `resources` table idea is on hold until findings justify it.
- Future AWS, topology and map design is documented in docs/FUTURE_ARCHITECTURE.md; do not implement it yet.
- No submission date pressure.
- Phase 1 (read-only) approved 2026-11-06. Every test changing allowance, searches, connections or resources needs its own safe procedure and approval. Compare expectation, Splunk evidence and OpsX conclusion; score alerts, grouping and usefulness too. Event-driven silence without alarm is correct behaviour.

**Why:** the user felt OpsX drifted into separate management systems and away from reducing manual SOC work.

**How to apply:** judge every change by manual work removed and reliability. See [[opsx-discuss-before-building]] and [[opsx-short-replies]].

Phase 1 report, 2026-11-06 (real lab): engine stable (2854 worker cycles, 0 failures), 1 customer, 1 Splunk, index opsx_aster, no forwarder facts. All 52 log types event_driven (85% of hours), so only 1 approved log-type item exists; health issue opened 37 times in 7 days; 2 of 155 closed issues have a cause.
