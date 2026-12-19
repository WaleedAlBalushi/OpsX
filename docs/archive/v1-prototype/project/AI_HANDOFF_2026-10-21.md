# OpsX — Handoff to the Next AI / Developer
**Date: 2026-10-21 | Authoritative branch: `feature/opsx-production-reshape` | Phase 1: Monitoring & Assurance | Status: lab prototype, not production-ready.**

**Read this first**, then `AGENTS.md`, `docs/project/CURRENT_STATE.md`, `docs/project/ROADMAP.md`, `docs/architecture/ARCHITECTURE.md`, `docs/ui/DESIGN_SYSTEM.md` and the relevant code. The feature branch is significantly newer than `main`; older October 14 or September status documents are historical. This document is based on code inspection and user-provided runtime outputs; documentation changes do not count as a new test run.

## Product purpose and guardrails
OpsX is a self-hosted, provider-neutral **SOC Engineering Operational Assurance Platform**. It checks **expected customer service packages, sources, licenses, SIEM ingestion, infrastructure and active components vs actual trustworthy evidence**, reports explainable HEALTHY/WARNING/CRITICAL/UNKNOWN verdicts with confidence, and helps SOC engineers investigate and track issues. It is **not** a SIEM/EDR/cloud-monitor replacement, ITSM replacement, general SOC threat detector or remediation/orchestration engine. Beyon Cyber is the first reference context, not a hard-coded dependency.

**Current user instruction: Phase 1 only. Phase 4 authentication/RBAC/security hardening remains frozen until the user explicitly authorizes it. No production exposure.** Do not modify or push new code without explicit user approval. User runs shell commands in WSL; AI reads the GitHub repository and sends **copy-paste executable commands**, preferably a full meaningful milestone rather than fragmented microsteps. User declined installing another virtual machine just for demonstration.

## Development environment
- WSL Ubuntu at `~/OpsX`, current branch `feature/opsx-production-reshape`, NestJS API (3000), React/Vite frontend (5173), PostgreSQL 17 Docker, ~60-second independent worker. Local Splunk Enterprise lab in Docker `opsx-splunk`, REST 8089, HEC 8088, UI 8000.
- Separate `~/splunk-lab` BOTSv3 dataset, SQLite simulation queues/spools/checkpoints and Python replay/assurance processes. They are *not* provisioned or necessarily started by `docker compose up`. Don't reset or delete them.
- Three **fictional** customers using ONE Splunk instance and three distinct indexes: Aster Finance / `opsx_aster` / 5 expected source-field identities; Cedar Logistics / `opsx_cedar` / 4; Nova Retail / `opsx_nova` / 9. Total **18 expected log-source identities**. Original historical `index=botsv3` is unchanged; replay preserves original host/source/sourcetype and original event time separately from synthetic recent arrival. The `serverless` host identity is an aggregate feed, not necessarily a physical server.

## Existing features — do not recreate them
| Feature | Current owner files | Provenance / limitation |
|---|---|---|
| Canonical model | ``backend/migrations/0001..0009``; `managed_components`, active `service_baselines` / `baseline_items`, mappings | Customer->environment->service->component requirements and typed observations |
| Splunk integration | `backend/src/integrations/connectors/splunk/`, runtime connector runner | Actual local Splunk REST search, lab customer indexes, shared Splunk platform |
| Source reporting | `source-freshness.evaluator.ts`, `daily-host-report.controller.ts`, `DailyHostReport.tsx` | Compare expected identities vs indexed last-event; NOT_REPORTING != machine DOWN |
| Daily host sheets | `daily-host-snapshot.controller.ts`, `daily-report-scheduler.ts`, `daily_host_snapshots` | Current table, saved Asia/Bahrain snapshots, history, .xlsx; worker after default 08:00 |
| License/ingestion | `license-attribution.service.ts`, `license-assurance.evaluator.ts`, `LicenseDashboard.tsx`, migration 20261022–24 | Host-license byte attribution may be PARTIAL; no invented GB/day limits; raw-event estimate != billable bytes |
| SIEM indexing | `splunk-index-ingestion.evaluator.ts`, `siem-index-ingestion.controller.ts`, `IndexIngestionPanel.tsx`, migration 20261027 | Indexed event count /15m, inactivity thresholds, P95 `_indextime-_time` and customer issue transitions |
| Operational failure patterns | `siem-failures.controller.ts`, `SplunkFailurePanel.tsx`, migration 20261028 | Shared Splunk `_internal` matched patterns, query-level dedup; "0 events" means zero matched patterns |
| Searchable delivery sample | `scripts/lab/reconcile_hec_index.py`, `publish_delivery_assurance.py`, migration 20261029 | Sample HEC accepted event IDs against actual Splunk search; NOT complete zero-loss SLA |
| Simulated customer infrastructure | `resource-replay.ts`, `resource-assurance.ts`, `resource-metrics.controller.ts` | BOTSv3-derived CPU/RAM/disk/EC2/LB-like metrics in canonical observations/assurance, not real servers |
| Real Linux LAB host monitoring | `20261030_real_server_monitoring.sql`, `real-servers.controller.ts`, `RealServerInfrastructure.tsx`, `linux_host_collector.py` | Actual WSL /proc CPU/RAM/disk/uptime -> new standalone monitored_server tables, ``/platform``; not mapped to customer assurance |
| Remote Linux SSH collector | `remote_linux_collector.py` | Prepared for separate approved Linux hosts; no separate VM successfully registered; inherits **incorrect LOCAL** provenance labeling from shared publish function |
| OpsX internal platform | `internal-infrastructure/`, `InfrastructureCommandCenter.tsx` | Docker API/worker/Postgres/Splunk measurements on `/platform/internal`, not customer machines |
| Service / issues | `ServiceWorkspace.tsx`, `service-delivery.controller.ts`, `customer-issues/customer-issue.service.ts` | Sources->collector->transport->SIEM->processing stage, issue episode transitions, investigations |
| Lab simulated queues | `scripts/lab/`, `pipeline-monitoring/`, `SimulationLab.tsx` | Collector/transport queue simulation, NOT verified VPN health |
| Navigation | `frontend/src/Workspace.tsx` | Overview, customer, assets, customer issues, host report, licensing, SIEM, real Linux, internal Docker; simulation route exists but removed from normal nav |

**User-reported 2026-10-20 evidence:** 20/20 exact accepted event IDs were found searchable for each of 3 indexes (60/60 sample). Aster snapshot showed HEALTHY, **1884 indexed events/15m**, **0.1-second P95 indexing lag**, 20/20 sample verification. Splunk operational failures panel displayed **zero matching high-signal patterns**, NOT zero Splunk errors. Prior user sessions reported backend/frontend builds and Docker deployment. These are NOT fresh CI/E2E outcomes from this docs update.

## Major actual gap (do this first)
**Two separate infrastructure domains need unification, not a new monitoring engine or new dashboard.**

1. Canonical customer: `managed_components -> baseline_items -> observations -> assurance_results -> customer_issues`. Replayed resource evaluator already supports simulated CPU/RAM/disk.
2. Real Linux samples: `monitored_servers -> monitored_server_samples -> GET /real-servers -> /platform`. API calculates display-level metric statuses but **does NOT write customer baseline assurance findings or tickets, nor canonical component mappings**.
3. WSL is a **LAB unassigned host**, not one of Aster/Cedar/Nova's physical customer servers. Splunk host field != physical server availability; DO NOT guess mappings. Fix the remote collector's inherited `LINUX_PROCFS_LOCAL` source marker before claiming SSH-origin readings.

### Four intended coordinated milestones
**A — Unified Infrastructure Assurance (FIRST):** define explicitly approved stable server->canonical component/service mapping, preserve customer/LAB and real/simulated provenance, reuse normalized observations and existing required baseline thresholds/evaluators; evaluate fresh CPU/RAM/disk/uptime/monitor freshness, UNKNOWN when stale or missing; emit traceable assurance results and customer issues only for correctly scoped supported evidence; show it in existing customer Monitoring tab and history. Keep local WSL LAB independent, and existing Docker `/platform/internal` separate. Test high-resource, missing collector, recovery, issue lifecycle, customer isolation.

**B — Expected package vs actual:** reuse existing customer/service baselines and license/ingestion rules. Identify what should be present and what was observed vs NOT_MODELED/UNKNOWN; never invent a contract, package limit or active collector/VPN proof.

**C — Unified SOC workflow:** customer overview->service->source/SIEM/index/delivery/license/server->finding->ticket->recovery; correct stage attribution; lab failure scenarios with negative evidence/UNKNOWN cases.

**D — Stabilization/demo:** backend/frontend builds and tests, blank DB migration checks, relevant API/browser smoke, XLSX, replay/collector reproducibility, UI reuse/dedup, runbooks, evaluation evidence and updated docs. Phase 4 remains frozen.

## Critical evidence rules
- NO DATA != HEALTHY. Connector unavailable != customer server DOWN. Stale success != current health. Known CRITICAL must not be suppressed by unrelated UNKNOWN.
- HEC ACK != confirmed indexing; searchable sampled IDs != all event delivery completeness. Splunk shared `_internal` errors are not index/customer-specific faults without correlation.
- Host license attribution is often PARTIAL; `len(_raw)` is raw size estimate not official license billing. Simulated EC2/LB metrics != live AWS.
- Source event time, replay arrival, collection time, evaluation time and confidence must be separated.
- Logical Collector/Transport labels are queue simulations; modelled dependencies are not network topology discovery.

## Next AI instructions
**Before coding**, inspect listed owner files and actual branch; identify duplicate features and the concrete gap. User wants simple explanation and one robust WSL implementation block per substantial milestone (schema+backend+frontend+tests+deploy), not repeated manual mini-steps. Avoid fragile exact-text patch anchors unless validated locally; do not claim code was built or events tested when they were not. Do not generate keys/credentials, start remote monitoring or push/commit further code without user approval. Do NOT introduce a new VM prerequisite.

## Safe initial WSL checks
```bash
cd ~/OpsX
git switch feature/opsx-production-reshape
git pull --ff-only origin feature/opsx-production-reshape
docker compose ps -a
curl -fsS http://localhost:3000/health
curl -fsS http://localhost:3000/daily-host-report/current
curl -fsS http://localhost:3000/real-servers
curl -fsS http://localhost:3000/siem-index-ingestion
curl -fsS http://localhost:3000/license-attribution
(cd backend && npm run build && npm test)
(cd frontend && npm run build)
```
No destructive DB actions or resets of SQLite queues/spools/checkpoints.
