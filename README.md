# OpsX

> **Self-Hosted Operational Assurance Platform for SOC / Security Engineering**

OpsX helps SOC / Security Engineering teams understand whether a managed service is operating as expected, where a problem exists, what may be affected, and what evidence supports that conclusion.

Beyon Cyber is the first reference environment and requirements source, but the OpsX core remains **organization-neutral and provider-neutral**.

Core question:

> **Is the managed service healthy, where is the problem, what is affected, and why?**

OpsX does not replace a SIEM, monitoring platform, cloud platform, EDR, ITSM system, or CMDB. It sits above operational systems as an **operational-assurance layer**.

---

## Current Status — 2026-09-30

OpsX now has a working end-to-end MVP/demo:

- NestJS + TypeScript backend;
- independent worker runtime;
- PostgreSQL 17;
- Docker Compose runtime;
- provider-neutral connector architecture;
- deterministic assurance engine;
- topology/dependency impact;
- operational-event normalization/classification;
- read-only troubleshooting;
- React + Vite + TypeScript frontend;
- operational dashboard;
- service investigation view;
- Active Issues queue;
- activity timeline;
- ingestion/license gauge;
- proposed Change Approval frontend workflow;
- `opsx.sh` local management script;
- automated backend tests.

The next phase is **SOC Engineering validation, first real connector selection, and pilot hardening**.

---

## First Reference Service

The first implemented domain is managed log-delivery assurance:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Processing
```

Current demo topology:

```text
SERVER-04 / SERVER-STALE / SERVER-NODATA
    -> COLLECTOR-01
    -> VPN-01
    -> SIEM-01
    -> PROCESSOR-01
```

Current demo conditions intentionally show multiple states at once:

```text
SERVER-04        SOURCE_FRESHNESS   HEALTHY
SERVER-STALE     SOURCE_FRESHNESS   CRITICAL
SERVER-NODATA    SOURCE_FRESHNESS   UNKNOWN
COLLECTOR-01     COMPONENT_HEALTH   HEALTHY
VPN-01           COMPONENT_HEALTH   WARNING
SIEM-01          COMPONENT_HEALTH   CRITICAL
PROCESSOR-01     COMPONENT_HEALTH   HEALTHY
Managed Service  INGESTION_USAGE    WARNING
```

Current ingestion example:

```text
18 GB/day / 20 GB/day = 90% utilization -> WARNING
```

Operational-event examples:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL -> SIEM-01
NORMAL_EVENT      -> INFO
```

---

## Expected vs Actual

OpsX is built around a simple model:

```text
Expected State
      +
Observed State
      +
Integration/Data Health
      +
Known Dependencies
      ↓
Explainable Operational Assurance
```

Every assurance result should be able to explain:

- what was expected;
- what was observed;
- which rule was applied;
- why the result is Healthy / Warning / Critical / Unknown;
- whether the evidence is trustworthy;
- what may be affected;
- what the engineer should check next.

Core safety rules:

```text
NO DATA != HEALTHY

INTEGRATION DOWN != CUSTOMER COMPONENT DOWN

KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

---

## Implemented Assurance Areas

### Source / Host Reporting

Checks whether an expected source is reporting within its configured freshness window.

Examples:

```text
SERVER-04      -> Healthy
SERVER-STALE   -> Critical
SERVER-NODATA  -> Unknown
```

### Ingestion / License / Capacity

Compares actual ingestion against configured package/capacity expectations.

Current demo:

```text
Actual: 18 GB/day
Limit: 20 GB/day
Warning threshold: 80%
Result: WARNING
```

### Component Health

Normalizes operational state such as:

```text
UP        -> HEALTHY
DEGRADED  -> WARNING
DOWN      -> CRITICAL
No data   -> UNKNOWN
```

### Operational Events

Events are normalized and classified deterministically:

```text
IGNORE
INFO
WARNING
CRITICAL
```

Known noise can be excluded from the default investigation experience without deleting the evidence.

### Dependency / Impact

OpsX follows explicit component relationships to show components that may be affected by a selected dependency.

Impact is **potential modeled exposure**, not proof of root cause or outage.

---

## Frontend

The working React/Vite/TypeScript frontend includes:

- operations overview;
- assurance summary cards;
- operational-health distribution;
- pipeline-stage visualization;
- ingestion/license utilization gauge;
- integration-health visualization;
- Active Issues queue;
- recent operational activity;
- customer/service cards;
- service topology view;
- direct component investigation;
- expected-vs-actual evidence;
- related events;
- dependency impact;
- troubleshooting guidance.

Typical investigation flow:

```text
Dashboard
  -> Active Issue
  -> Investigate
  -> Selected Service / Component
  -> Expected vs Actual
  -> Related Event
  -> Potential Impact
  -> Troubleshooting Guidance
```

---

## Proposed Change Approval Extension

SOC Engineering feedback indicated the management use case is more useful for **approval** than reporting alone.

A frontend prototype now demonstrates:

```text
1. Change Request
2. Operational Impact Review
3. Management Approval
```

The requester selects a target component and planned change window. OpsX reuses current assurance and dependency-impact data so the approver can see modeled exposure and current operational problems before deciding.

Prototype decisions:

```text
APPROVE
REJECT
REQUEST CHANGES
```

Important: this is currently a **frontend prototype**, not a production approval engine. There is no backend persistence, authenticated approver identity, RBAC, audit history, or ITSM integration yet.

An approved change must never hide or downgrade a real assurance finding.

See `docs/project/CHANGE_APPROVAL.md`.

---

## API

Implemented read APIs:

```text
GET /health
GET /overview
GET /assurance
GET /operational-events
GET /integration-health
GET /impact/:componentId
GET /troubleshooting/:findingKey
GET /topology/:environmentId/:serviceId
```

See `docs/api/API.md`.

---

## Architecture

Working stack:

```text
Frontend:     React + Vite + TypeScript
Backend:      NestJS + TypeScript
Database:     PostgreSQL 17
Runtime:      Docker Compose
Architecture: Modular Monolith
Integrations: Provider-neutral connectors
```

High-level flow:

```text
External System
    -> Connector
    -> Normalization / Mapping
    -> PostgreSQL
    -> Assurance / Event Classification / Impact
    -> NestJS API
    -> React Frontend
```

The worker performs background collection and assurance evaluation even when no user has the dashboard open.

---

## Start OpsX

The easiest local/demo method is the root management script:

```bash
chmod +x opsx.sh
./opsx.sh
```

Direct commands:

```bash
./opsx.sh start
./opsx.sh restart
./opsx.sh stop
./opsx.sh status
./opsx.sh logs
./opsx.sh test
./opsx.sh rebuild
./opsx.sh open
```

Current local URLs:

```text
Dashboard: http://localhost:5173
API:       http://localhost:3000
```

Manual backend runtime:

```bash
docker compose up -d
```

Manual frontend runtime:

```bash
cd frontend
npm run dev
```

---

## Testing

Backend automated suite:

```text
30 tests
```

Coverage includes:

- source freshness;
- ingestion usage;
- component health;
- operational-event classification;
- dependency-impact traversal;
- PostgreSQL-backed API integration tests.

Frontend build validation:

```bash
cd frontend
npm run build
```

Complete project validation:

```bash
./opsx.sh test
```

See `docs/testing/TESTING.md`.

---

## Current Boundaries

OpsX intentionally does **not** currently provide:

- autonomous remediation;
- production command execution;
- opaque AI/LLM health decisions;
- production SSO/RBAC;
- real vendor connectors yet;
- hosted multi-tenant SaaS;
- Kubernetes/microservices without demonstrated need;
- persisted Change Approval until requirements are confirmed;
- a replacement for enterprise ITSM.

---

## Next Priorities

1. Review the complete MVP with SOC Engineering.
2. Confirm authoritative data sources.
3. Confirm first real SIEM/monitoring connector.
4. Confirm read-only access and network requirements.
5. Validate real topology/shared-component relationships.
6. Confirm whether Change Approval becomes official persisted scope.
7. Add authentication/RBAC and production deployment hardening.

---

## Documentation

Important current sources of truth:

- `docs/project/CURRENT_STATE.md`
- `docs/project/PRODUCT_VISION.md`
- `docs/project/MVP_SCOPE.md`
- `docs/project/ROADMAP.md`
- `docs/project/OPEN_QUESTIONS.md`
- `docs/project/CHANGE_APPROVAL.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/api/API.md`
- `docs/ui/UI.md`
- `docs/deployment/DEPLOYMENT.md`
- `docs/testing/TESTING.md`
- `docs/progress/2026-09-30-frontend-demo-and-change-approval.md`

The repository is the permanent project memory. Chats and working discussions should be reflected back into repository documentation when they become project decisions.

---

**OpsX — One operational view. Expected vs actual. Explainable assurance. Self-hosted. Extensible.**
