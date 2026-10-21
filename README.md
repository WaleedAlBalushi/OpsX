**October 21 current branch:** [AI Handoff](docs/project/AI_HANDOFF_2026-10-21.md) · [Current State](docs/project/CURRENT_STATE.md) · [Roadmap](docs/project/ROADMAP.md) · [Feature Matrix](docs/project/FEATURE_MATRIX.md). This feature branch has newer code than the October 14 main snapshot described below. Real Linux host inventory is at /platform, internal Docker health at /platform/internal. The priority is to unify existing host metrics with canonical customer assurance and issues—not build another monitoring engine. Phase 1 only; Phase 4 frozen.

---

# OpsX — SOC Engineering Operations & Assurance Platform

> **Run the BOTSv3 simulation:** `./scripts/lab/opsx-lab.sh` (prepared local `~/splunk-lab` required). [Quickstart](docs/lab/SIMULATION_QUICKSTART.md).

**Status:** Working multi-customer development/lab prototype; not production-ready.  
**Updated:** 2026-10-14 · **Current documentation:** [docs/README.md](docs/README.md) · **Design rules:** [docs/ui/DESIGN_SYSTEM.md](docs/ui/DESIGN_SYSTEM.md).

OpsX gives SOC/Security Engineering teams a **service-centric operational assurance layer** above their security and infrastructure monitoring systems. It compares **expected customer service commitments and baselines** with **observed operational evidence** so an engineer can identify the affected customer, service, pipeline stage or device and inspect the evidence behind the finding.

> Is the managed service behaving as expected, where is the problem, which components may be affected, and what evidence supports our conclusion?

OpsX **does not replace** Splunk/Sentinel, a SIEM, EDR, an infrastructure monitoring service, a CMDB, or an ITSM platform. The initial Beyon Cyber collaboration informs requirements; OpsX is designed to remain organization- and provider-neutral.

## Current implementation at a glance

- **Backend:** Node.js 22, NestJS/TypeScript modular monolith, separate API and worker processes, PostgreSQL 17, versioned SQL migrations, Docker Compose.
- **Data model:** customers -> environments -> managed services -> components; active baselines, configured dependencies, external resource mappings, integrations, observations, operational events, assurance rules/results, tickets and history.
- **Connectors:** generic capability-based integration interface; mock connector and a working **Splunk connector for the development lab**. Integrations are designed to collect read-only telemetry; additional vendor support is future work.
- **Assurance:** explainable status `HEALTHY`, `WARNING`, `CRITICAL`, `UNKNOWN`; evidence confidence is separate. Checks cover source freshness, ingestion usage/estimates, component health, resource utilization and pipeline/processing signals with context-specific evaluator logic.
- **SOC issue workflows:** customer and internal issue records, tickets generated from assurance transitions, episode/history tracking, acknowledge, assign and investigation notes (lab UI; not production authorization).
- **Frontend:** React 19, Vite 8, TypeScript, React Router, React Flow, Recharts and Lucide icons. Collapsible sidebar, overview, customers, service topology, device details, tickets, internal platform, SIEM analytics, and BOTSv3 simulation lab.
- **Lab:** BOTSv3 historical security events are replayed into simulated customer collection/transport queues and delivered to Splunk HEC. Dedicated queue assurance captures backlog, pauses, timeouts and recovery evidence.

## High-level design

```mermaid
flowchart LR
  External[Splunk / Mock / Approved Sources] --> Conn[Provider Connectors]
  Conn --> Store[(PostgreSQL)]
  Baseline[Expected Services / Baselines] --> Engine[Worker Assurance]
  Store --> Engine
  Engine --> Store
  Store --> API[NestJS API]
  API --> UI[React Investigation Workspace]
  Replay[BOTSv3 Replay Lab] --> Queues[Simulated Collector / Transport]
  Queues --> HEC[Splunk HEC]
  Queues --> LabAssurance[Queue Assurance Publisher]
  LabAssurance --> Store
```

The arrows express application/data dependencies, **not automatically discovered physical network connectivity**.

## Quick start (local WSL/development)

Requirements: Docker and Docker Compose, Node.js/npm, and correctly configured local `.env` values (never commit secrets).

```bash
cd ~/OpsX
./opsx.sh start
# Or Docker only:
docker compose up -d --build postgres migrate api worker
curl -fsS http://localhost:3000/health
cd frontend && npm ci && npm run dev
```

Frontend: `http://localhost:5173`; API: `http://localhost:3000`. Vite proxies `/api` to the local NestJS API. Start the frontend only once; avoid port conflicts.

```bash
# Separate terminal, repository root
cd ~/OpsX
(cd backend && npm run build && npm test)
(cd frontend && npm run build)
```

The lab also depends on a **separately prepared** `~/splunk-lab` Splunk/BOTSv3 environment, not just `docker compose up`. See [lab instructions](docs/lab/BOTSV3_SIMULATION.md). Do not run replay against a real customer system.

## How to navigate

| UI route | Purpose |
|---|---|
| `/` | Cross-customer operations command center |
| `/customers` and `/customers/:customerId` | Customer portfolio and environment/service drill-down |
| `/customers/:customerId/services/:environmentId/:serviceId` | Pipeline, interactive dependencies, monitoring, incidents, evidence |
| `/customers/:customerId/devices/:deviceId` | Device findings, 24h metric charts, linked issues and evidence |
| `/assets` | Canonical inventory |
| `/tickets` and `/tickets/:id` | Customer issue queue and individual ticket investigation |
| `/platform` | Internal Docker architecture and six-hour CPU/memory history |
| `/platform/tickets` | Internal issue tracking |
| `/siem` | Splunk diagnostics, license observations and six-hour trends |
| `/simulation-lab` | BOTSv3 queue assurance, replay and recovery charts |

## Assurance safety principles

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
A STALE HEALTHY RESULT != CURRENT HEALTHY
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA
MODELLED DEPENDENCY != PROVEN OUTAGE
SIMULATED VPN != PHYSICAL VPN
HEC DELIVERY != VERIFIED INDEXING
```

## Known limitations and next work

This is a **prototype**. Authentication/SSO/RBAC, API write-action authorization, production secrets/TLS, CI/CD, broad E2E coverage, rollout/retention/backup policies, additional production integrations, and persistent Change Approval require further work. The existing Change Approval wizard is a **frontend-only demonstration**, not an approved workflow. Some legacy mock seeds/pages still exist and should not be mistaken for the newer active lab evidence.

For complete implementation and design detail, see [documentation index](docs/README.md), [current state](docs/project/CURRENT_STATE.md), [feature matrix](docs/project/FEATURE_MATRIX.md), [testing](docs/testing/TESTING.md), and [security](docs/security/SECURITY_STATUS.md).