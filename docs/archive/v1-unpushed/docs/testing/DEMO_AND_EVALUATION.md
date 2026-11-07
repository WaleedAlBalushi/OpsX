## 2026-10-21 demonstration extension

A truthful current demo can show 18 expected log-source identities, reporting sheet and dated XLSX, per-index 15m indexed event counts/P95 lag, sampled HEC accepted-to-searchable confirmation, partial licensing attribution, shared Splunk diagnostic patterns, separately measured WSL LAB Linux CPU/RAM/disk under /platform and BOTSv3-simulated customer infrastructure in the Service Monitoring tab. Prior user output verified a 60/60 searchable sample, not full data-loss prevention. Do NOT claim the WSL machine is a managed customer server or that three customer indexes are three Splunk instances. The most important work **not yet implemented** is merging real server metrics into canonical customer baseline assurance/tickets; report it openly. Capture fresh build and failure/recovery evidence before making product-quality claims.

---

# OpsX SOC Engineer Demo and Academic Evaluation Plan

**A working demonstration is not the final evaluation.** This document provides a short SOC Engineer storyline and a repeatable testing methodology aligned to the project goal.

## 6–8 minute stakeholder demonstration (development lab)

1. **Overview (45s):** Show customer footprint, fresh assurance priorities and issue counts. Explain expected vs actual and Unknown distinction.
2. **Customer investigation (75s):** Open Cedar Logistics (if configured), pick its service and show pipeline evidence, current risk driver and modeled topology.
3. **Device investigation (60s):** Pick a device, show real recorded metric history, measured window and evidence/provenance; distinguish replay from real Docker data.
4. **Platform and SIEM (60s):** Click API/worker/Postgres/Splunk on internal reference diagram, view six-hour Docker CPU/RAM; open SIEM index-level diagnostic/license charts and explain rolling windows.
5. **BOTSv3 lab (90s):** Demonstrate actual Collector/Transport queue state, simulate a pause for one synthetic customer, observe queue ageing. A ticket may require separate worker cycles; do not promise immediate timing.
6. **Ticket investigation and recovery (90s):** Open recorded ticket episode/timeline, show current engineer notes/actions if authorized, resume queue and show new assurance and issue transitions.
7. **Feedback (45s):** Ask which monitoring gaps matter most, authoritative baselines/telemetry providers and missing operational views.

If live replay is not in a known working state, **demonstrate earlier recorded lab evidence truthfully** and identify it as recorded. Do not stage hidden fabricated metrics, promise production monitoring or claim physical VPN faults.

## Problem and hypothesis

Operational engineers face fragmented tools for multi-customer SOC service monitoring; it is difficult to confirm expected delivery, source freshness, ingestion and infrastructure behavior. Hypothesis: a baseline-driven centralized OpsX workflow can detect controlled faults, preserve evidence and reduce investigation steps relative to manual navigation across separate systems. The magnitude of any benefit must be measured rather than assumed.

## Evaluation design

Use **controlled simulations** with known fault injection times, ground-truth state and scope. Repeat each scenario on at least three runs if feasible, vary scale and include negative cases. Record environment/replay workload, active baselines, integration configuration, event/observation times and worker intervals. Baseline/capacity thresholds are documented before tests, not tuned after to match desired result.

### Scenario matrix

| Scenario | Ground truth | Expected OpsX behavior |
|---|---|---|
| One simulated customer Transport paused with queued events | Fault injected at time T0 | Queue ageing -> warning/critical per lab rule; issue opens after synchronization |
| Resume and drain queue | Fault removed at time T1 | Subsequent fresh evidence -> recovery/issue resolution as supported |
| Collector queue pause | Collector held while replay running | Stage-specific backlog, customer scope preserved |
| Worker stopped | Queue publisher reports worker absent | Queue pending => critical, no queue => unknown; no false healthy |
| Splunk REST connector unavailable | Connector cannot collect | Integration health unavailable; no automatic "customer host DOWN" inference |
| Host source stops reporting | Expected source absent beyond window | Source freshness alert or Unknown depending on available evidence |
| Missing baseline/source mapping | Required relationship absent | Coverage unverified; no fabricated healthy score |
| High CPU/RAM/disk replay | Synthetic utilization crosses thresholds | Appropriate scoped resource warning/critical with provenance |
| Splunk `_internal` known noise | Diagnostic event matches ignore rule | Classified/suppressed from primary issues without deleting evidence |
| Healthy control scenario | Recent valid evidence and no injected fault | No spurious critical issue from missing unrelated signals |

### Measurements

- **Detection latency (seconds):** `first qualifying OpsX finding evaluation timestamp - fault injection timestamp` (report missing result as failure/timeout, not zero).
- **Ticket latency (seconds):** `issue opened_at - first qualifying finding evaluated_at`; distinguish worker interval from monitor interval.
- **Recovery recognition latency:** `first fresh healthy evaluation - resume action time`; issue resolution latency measured separately.
- **Detection recall:** `true positive controlled scenarios / all injected fault scenarios` with known ground truth.
- **False positive rate:** `false alerts / total healthy control evaluation windows` (define denominator precisely before comparison).
- **Correct customer attribution:** `correctly scoped findings and tickets / all evaluable alerts`.
- **Coverage:** expected sources/checks with valid evidence / all required configured baseline checks (count Unknown separately).
- **Investigation usability:** number of clicks/time to reach scoped reason, expected-vs-actual and ticket from overview; feedback from SOC engineer(s).
- **Performance:** API response time, UI interaction/chart render time, throughput of replay/worker, PostgreSQL growth and process resource cost.

No numerical improvement claim is warranted until collection, trial logs and baseline comparison are complete.

## Evaluation table template

| Run | Scope | Scenario | T0 | First finding | Ticket open | Resume | First recovery | Ticket resolved | Correct state/scope? |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Synthetic customer A | Transport pause | TBD | TBD | TBD | TBD | TBD | TBD | TBD |

Store evidence safely (screenshots, redacted API JSON, worker/publisher logs, CI results), clearly identify test data versus production, and record unexpected behavior. Review draft findings with SOC Engineering before claiming operational benefit.

## Post-demo feedback capture

Ask: Which check is most valuable? What is the authoritative service package/source baseline? Which SIEM/collector/VPN evidence is approved and available? Should OpsX link to an existing ITSM rather than own tickets? Are dashboards/diagrams operationally clear? What is missing for a production pilot? What should **not** be part of OpsX?

Turn feedback into prioritized issues/ADRs; do not expand scope silently.