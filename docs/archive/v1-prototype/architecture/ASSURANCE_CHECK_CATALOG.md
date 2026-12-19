# OpsX Assurance Check and Evidence Catalog

**2026-10-14.** This catalog supplements original `ASSURANCE_MODEL.md` and derives from current evaluators, controllers, lab publisher and migrations. It is not a guarantee every check is populated for every customer.

## State vs confidence

| Status | Meaning | Important limitation |
|---|---|---|
| `HEALTHY` | Evaluated evidence meets rule expectation | Does not prove all unmeasured dimensions are healthy |
| `WARNING` | Threshold exceeded/degraded/pipeline delay depending on rule | Not automatically a confirmed outage |
| `CRITICAL` | Critical rule violation or failed simulated queue condition | Investigate provenance, scope and confidence |
| `UNKNOWN` | No trustworthy/usable measurement or stale/ambiguous evidence | Must never be interpreted as Healthy |

Confidence vocabulary from schema: `COMPLETE`, `PARTIAL`, `STALE`, `UNAVAILABLE`. Status, confidence, `observed_at`, `evaluated_at`, record source and simulated/provenance metadata are **separate** dimensions. A recently evaluated record is not necessarily based on a recently observed event.

## Check implementations

| Check / key | Evaluator/source | Expected and actual | Notes |
|---|---|---|---|
| `SOURCE_FRESHNESS` | `source-freshness.evaluator.ts` | baseline max_age_minutes vs mapped `last_event_at` TIMESTAMP | No source / stale integration => Unknown as appropriate; reporting delay != host is down |
| `INGESTION_USAGE` | `ingestion-usage.evaluator.ts` | baseline GB/day capacity vs service usage observation | Original capacity assurance, may still have mock seeds |
| `INGESTION_ESTIMATE` | `customer-ingestion-estimate.evaluator.ts` + customer ingestion controller | estimated replay/observed bytes/event counts vs simulated package cap | `len(_raw)` ≠ Splunk license billable volume |
| `COMPONENT_HEALTH` | `component-health.evaluator.ts` | mapped `operational_state` (UP/DEGRADED/DOWN) | No reliable observation ≠ Healthy |
| `CPU_UTILIZATION` | `infrastructure/resource-assurance.ts` | `cpu_active_pct` / threshold | Resource evidence may be historical BOTSv3-replayed |
| `MEMORY_UTILIZATION` | `resource-assurance.ts` | `memory_used_pct` / threshold | Freshness and metadata constrain verdict |
| `DISK_UTILIZATION` | `resource-assurance.ts` | `disk_used_pct` / threshold, potentially mount-specific | Avoid blending separate partitions |
| `EC2_STATUS` | `resource-assurance.ts` | `ec2_status_check_failed_max` count | Lab replay signal; not proof of live AWS account monitoring |
| `LB_TARGET_HEALTH` | `resource-assurance.ts` | `unhealthy_target_count_max` | One unhealthy target not automatically service outage |
| `PIPELINE_MONITORING` (BOTSv3) | `scripts/lab/queue-assurance.py` | per-customer/stage queue depth, oldest pending, paused flag, worker running, delivered counter | **Simulated Collector/Transport**, evaluation freshness ~3min in service-incidents API |
| `PIPELINE_MONITORING` (TCP probes) | `pipeline-probe.runner.ts` | opt-in configured TCP reachability | Probe reachability ≠ tunnel/application health; default targets disabled |
| `PROCESSING_DIAGNOSTIC` | `service-delivery/processing-diagnostics.evaluator.ts` | mapped Splunk processing/internal events | Needs classification; not all platform errors are customer incidents |
| Internal platform assurance | `internal-infrastructure/internal-assurance.ts` | Docker asset running/health/CPU/memory samples | Running without health check -> unverified; stale ~180s |

## Simulation queue verdicts (specific example, not universal thresholds)

Publisher tracks each synthetic customer and `COLLECTOR`/`TRANSPORT` stage in SQLite. If pipeline worker is absent: queued work -> Critical, no queue -> Unknown. Paused stage: queued oldest age >=10 seconds -> Critical, otherwise Warning. Active stage with nonempty queue oldest >=30 seconds -> Warning. If recent HEC delivery exists (within 300 seconds) and no above condition -> Healthy; otherwise Unknown. Queue assurance result persists simulation flag, workerRunning, paused, queueDepth, oldestPendingSeconds, acceptedTotal, deliveredTotal, HEC target, indexingVerified:false. **Do not generalize 10s/30s to production SLAs.**

## Freshness/visual windows

| View | Code-level window | Meaning |
|---|---|---|
| Internal asset current status | stale after ~180s | Docker observed sample age |
| Service incident stage | current if evaluated within ~180s | simulated queue verdict evaluation |
| Many overview/service/device latest findings | often 300s recent-evaluation check | does not alone validate underlying observedAt |
| Internal infrastructure trends | 6h, 5min bucket | latest sample per bucket |
| SIEM analytics trends | 6h, 5min bucket | repeated 15min diagnostics and 24h license windows |
| Simulation Lab trends | 6h, 5min bucket | queue and cumulative delivery |
| Device metrics | 24h, max 80 rows per metric/mount | numeric observations only |

Treat thresholds and stale conditions as **per-rule contracts**; do not refactor into one global threshold without evidence.

## Issue lifecycle (customer and internal domains)

`assurance_results` are evaluated -> `syncCustomerIssues()` queries recent active baseline-backed checks -> matched scope key finds existing issue -> transitions `OPENED`, `ESCALATED`, `DEESCALATED`, `RESOLVED`, `REOPENED` (as applicable) -> `customer_issue_events` persist episode/history. `UNKNOWN` is explicitly skipped in customer issue synchronization: it must **not** automatically resolve an existing incident. A recovered `HEALTHY` can resolve an open issue; this reflects configured rule evidence, not necessarily external remediation acknowledgement. Acknowledge/assignment/note actions also add history records. Similar separate flow exists for internal issues.

## Operational event classification

Provider events are normalized and matched by deterministic event rules, yielding classifications such as `IGNORE`, `INFO`, `WARNING`, `CRITICAL`. Known noise may be filtered from default dashboards but evidence should remain queryable. Splunk platform `_internal` errors are diagnostic evidence; their severity is not an automatic customer root cause claim.

## Validation checklist for a new assurance check

1. Baseline item and scope defined, unit and thresholds explicit.
2. Connector observation/event origin and timestamp trustworthy.
3. Failure/unknown behavior designed (including missing source, stale, bad mapping and integration failure).
4. Expected snapshot/actual snapshot and confidence recorded.
5. Repeat evaluations deduplicated to latest effective scope by API; issue sync not creating duplicate issues.
6. Tests cover Healthy/Warning/Critical/Unknown, transitions and recovery.
7. UI labels explain observed-vs-simulated, last measured/evaluated, expected-vs-actual and dependency implications.
8. Update `FEATURE_MATRIX`, API docs, demo/evaluation methodology and design semantics.