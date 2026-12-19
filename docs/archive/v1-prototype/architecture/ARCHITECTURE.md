## 2026-10-21 architecture addendum — feature/opsx-production-reshape

This addendum supersedes older main-branch status in this file. Current worker additionally runs Splunk index-ingestion assurance, customer license assurance, and daily host snapshot scheduling (Asia/Bahrain after 08:00). The one lab Splunk Enterprise instance holds three fictional customer indexes: opsx_aster (5 expected host identities), opsx_cedar (4), opsx_nova (9), retaining original botsv3 historical source data.

Index monitoring now includes events per rolling 15 minutes, last-indexed timestamp, P95 _indextime minus _time, matched shared _internal diagnostic patterns, and sampled exact HEC accepted-to-searchable IDs saved in lab_delivery_samples. Partial host license attribution is separate from raw _raw-size estimates. Neither shared _internal error nor Splunk source host-field absence automatically proves a physical customer machine down.

**Current architectural seam:** canonical customer resource assurance uses managed_components + active baseline_items + observations + assurance_results + customer_issues. Real WSL Linux /proc readings use monitored_servers + monitored_server_samples and GET /real-servers on /platform, without canonical customer mappings or auto customer tickets yet. Internal Docker platform remains /platform/internal. Fix that seam before adding another monitoring engine/dashboard. See docs/project/AI_HANDOFF_2026-10-21.md.

---

# OpsX System Architecture — October 2026

**Reference:** `main` 2026-10-14. This refresh supersedes the September-only mock MVP architecture description while preserving ADR-0001–0007 as the original rationale.

## Design intent

An **organization-neutral, self-hosted SOC Engineering Operations and Assurance Platform**. It sits above monitoring and security systems, compares actual telemetry against expected service baselines, creates explainable results and persistent operational issue records, and supports engineer investigation. A single organization per deployment is the initial deployment assumption; multiple **customers** can be modeled within that organization. This is distinct from hosted multi-tenant SaaS tenant isolation.

Core: **expected baseline + typed observation/events + provider/mapping quality + rule + dependency context -> assurance status/confidence and linked issues**.

## Runtime architecture

```mermaid
flowchart TD
  Browser[React / Vite / React Router UI] --> API[NestJS HTTP API]
  API --> DB[(PostgreSQL 17)]
  Worker[NestJS independent worker] --> DB
  Worker --> Registry[Provider-neutral connector registry / runner]
  Registry --> Mock[Mock connector - historical test fixtures]
  Registry --> Splunk[Splunk lab connector - read-only]
  Splunk --> SIEM[Splunk REST Search API]
  Worker --> Evaluators[Deterministic assurance and ticket synchronization]
  Evaluators --> DB
  LabReplay[BOTSv3 historical replay] --> Collector[Simulated Collector queue]
  Collector --> Transport[Simulated Transport queue]
  Transport --> HEC[Splunk HEC]
  LabQueue[Local queue assurance publisher] --> DB
  LocalMonitor[Local Docker monitoring process] --> DB
  DB --> API
```

The **lab replay/queue/monitor process scripts are separate from the Docker Compose API/worker/database runtime**. No Redis/message broker/microservice orchestration is required for current lab model. `migrate` is a one-shot migration container; PostgreSQL persists on a Docker volume.

## Core modules

- `backend/src/customers`, `inventory`, `topology`, `impact`: canonical customer, service, component, and dependency context.
- `integrations/core`, `integrations/runtime`, `integrations/connectors`: provider-agnostic collection, capabilities, mapping, persistence and health.
- `observations`, `operational-events`: normalized measurements, event classification and provenance.
- `assurance`: deterministic baseline-driven fresh-source, ingestion, component-health and estimated-ingestion logic.
- `infrastructure`: active service-stage coverage, resource snapshot/evaluation and lab resource replay.
- `service-delivery`, `pipeline-monitoring`: stage assurance, incidents, source delivery evidence, optional TCP probe evidence and processing diagnostics.
- `internal-infrastructure`: Docker asset measurements, internal assurance and operational incidents.
- `customer-issues`: persisted customer incidents, transitions, assignment/acknowledgement and notes.
- `devices`, `operations-visuals`, `siem-operations`, `simulation-lab`: bounded reporting APIs used by modern chart/diagram pages.
- `frontend/src`: single routed `Workspace.tsx` shell and domain screens; `lib/api.ts` is the API boundary.

## Worker cycle (implementation order)

`backend/src/worker/main.ts` executes on startup and approximately every `WORKER_INTERVAL_MS` (Docker default 60 seconds). An in-process lock prevents overlapping cycles. Actual sequence:

1. `connectorRunner.run()` (integration test, discovery, observations/events, integration health)
2. `replayInfrastructureMetrics()` (lab resource replay)
3. `assuranceRunner.run()` — `SourceFreshness`, `IngestionUsage`, `ComponentHealth`, `CustomerIngestionEstimate`
4. `evaluateLabResources()`
5. `runInternalAssurance()`
6. `syncInternalIssues()`
7. `runPipelineProbes()` (only enabled/configured targets)
8. `evaluateProcessingDiagnostics()`
9. `syncCustomerIssues()`

The BOTSv3 `queue-assurance.py` process separately reads `~/splunk-lab/simulator/pipeline_queue.sqlite3` and publishes customer-specific `BOTSV3_PIPELINE_QUEUE` assurance; it must be running for up-to-date queue evidence. Its default loop interval in the lab manager is 30 seconds.

## Canonical domain relationships

```mermaid
flowchart LR
  Customer --> Environment
  Environment --> Service[Managed Service]
  Service --> Baseline[Active Service Baseline]
  Baseline --> Check[Required Baseline Items]
  Check --> Component[Managed Component]
  Component --> Dependency[Component Dependencies]
  Integration --> Mapping[External Resource Mapping]
  Mapping --> Component
  Integration --> Observation
  Observation --> Assurance[Assurance Result]
  Baseline --> Assurance
  Assurance --> Ticket[Customer or Internal Issue]
  Ticket --> Event[Issue Events / History]
```

Some baseline items are service-level (component null) and some are component-level; no fake "all metrics belong to one host" assumption. Evidence links and confidence provide traceability.

## Three separate meanings of a pipeline

1. **Customer service model**: Source -> Collector -> Transport/VPN -> SIEM -> Processing, usually a configured baseline, not an automatically observed network.
2. **Actual OpsX collection data path**: provider adapter -> normalized observation/event -> PostgreSQL -> assurance -> REST API -> UI.
3. **BOTSv3 lab scenario**: historical records -> simulated Collector -> simulated Transport -> HEC acknowledgement -> assurance publisher; this does not mean production VPN connectivity or verified indexing.

Never connect these in diagrams without labeling which meaning is intended.

## Topology semantics

`component_dependencies` expresses `DEPENDS_ON`; impact follows downstream dependents. React Flow arrows are converted for readability, displaying required-by relationship. The browser cannot claim all network paths or root cause from the model alone. Missing topology data should be represented as `not modeled`, not absent actual traffic.

## Multi-customer scope, security and write boundaries

Customer/environment/service IDs model operational records. They do **not** provide authorization. API reads and engineer ticket POST/PATCH actions remain unauthenticated in this prototype. No production exposure until authentication/RBAC/authorization is completed. Connector ingestion is intended read-only; ticket ownership/notes and lab CLI queue control are separate, bounded forms of writes.

## Deployment

`docker-compose.yml`: `postgres` (`5433:5432` host dev mapping), `migrate`, `api` (`3000:3000`), `worker`. Local frontend development via Vite (`5173`) proxies `/api` to NestJS (`3000`). External Splunk lab environment and some Python process state reside outside Compose and require separate provisioning.

## Future-proofing

Add providers through connector contract; add assurance dimensions as rule/evaluator/baseline combinations with proper evidence and tests; keep query/pagination performance bounded; move beyond lab only with approved sources, identity, retention and deployment controls. Refer to `ASSURANCE_CHECK_CATALOG.md`, `SCHEMA_EXTENSIONS.md`, and `../ui/DESIGN_SYSTEM.md`.