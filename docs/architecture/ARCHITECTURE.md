# OpsX Architecture

**Status:** Working conceptual/application architecture  
**Scope:** Durable architecture boundaries. Technology-specific implementation details remain provisional unless recorded in ADRs.

## 1. Architectural Goal

OpsX must centralize operational assurance without becoming the monitoring system, SIEM, EDR platform, cloud-management platform, or remediation system underneath it.

The architecture must support:

- expected customer/service baseline,
- live operational observations,
- read-only external integrations,
- vendor normalization,
- deterministic assurance,
- history and explainability,
- integration/data health,
- a SOC Engineering frontend,
- mock-first development.

---

## 2. High-Level Architecture

```mermaid
flowchart TB
    USER["SOC Engineer"]

    subgraph OPSX["OpsX"]
        UI["Web Frontend"]
        API["Backend API"]
        WORKER["Worker / Scheduler"]
        ADAPTERS["Integration Adapters"]
        MAP["External Resource Mapping"]
        NORM["Normalization Layer"]
        DB[("PostgreSQL")]
        ENGINE["Deterministic Assurance Engine"]
    end

    subgraph EXT["External Operational Systems"]
        BASE["Authoritative Baseline Source - TBD"]
        ING["Ingestion System - TBD"]
        SRC["Source Monitoring - TBD"]
        INFRA["Infrastructure / AWS Monitoring - TBD"]
    end

    USER --> UI --> API
    API --> DB

    WORKER --> ADAPTERS
    ADAPTERS --> ING
    ADAPTERS --> SRC
    ADAPTERS --> INFRA
    ADAPTERS --> MAP --> NORM --> DB

    BASE --> DB

    DB --> ENGINE
    ENGINE --> DB
```

---

## 3. Application Shape

OpsX uses:

- a separate web frontend,
- one modular-monolith backend codebase,
- a backend API runtime,
- a worker/scheduler runtime using the same backend codebase,
- PostgreSQL as the working persistent datastore.

API and worker are **separate runtime processes, not separate services/repositories**.

Do not split OpsX into microservices without a demonstrated requirement and an ADR.

---

## 4. Logical Backend Modules

Conceptual modules:

```text
backend/
├── api/
├── worker/
├── customers/
├── environments/
├── baselines/
├── components/
├── integrations/
├── normalization/
├── observations/
├── assurance/
├── integration-health/
└── persistence/
```

Final folders depend on the selected backend framework.

### Module Responsibilities

**Customers / Environments**
- managed-customer identity,
- environment grouping,
- logical customer separation.

**Baselines**
- approved expected service state,
- version/effective-state handling to be designed.

**Components**
- internal managed components independent of vendor identity.

**Integrations**
- vendor-specific connection/collection behavior behind adapter contracts.

**Normalization**
- translate provider-specific values into OpsX observations.

**Observations**
- persistent actual-state facts.

**Assurance**
- deterministic rules and aggregation.

**Integration Health**
- collection success/failure/freshness independent of customer health.

---

## 5. Background Worker

Collection must not depend on a user opening the frontend.

The worker/scheduler should:

1. determine due integrations/collections;
2. call the appropriate adapter;
3. record collection/integration health;
4. map external resources to internal components;
5. normalize provider data;
6. persist observations;
7. trigger or schedule assurance evaluation.

Exact scheduling, concurrency and retry technology are not yet locked.

Redis/message queues are not required until a real need appears.

---

## 6. Frontend Boundary

The frontend consumes OpsX domain/API responses.

It must not need to understand:

- CloudWatch namespace details,
- vendor source schemas,
- provider authentication,
- provider-specific error formats.

A provider change should primarily affect the adapter/normalization layer, not the UI.

Frontend framework is provisional pending SSO/authentication requirements.

---

## 7. Integration Boundary

Each external system is isolated behind an adapter.

Conceptual responsibilities:

```text
test connection
collect resource/component references
collect observations
report integration/collection health
```

The exact code interface is not locked yet.

Real and mock adapters must use the same core contract.

---

## 8. External Resource Mapping

Provider resource identities must map to internal `ManagedComponent` records.

Example:

```text
AWS i-12345
Monitoring host-00982
        ↓
OpsX ManagedComponent SERVER-01
```

Do not add vendor-specific identity columns such as `aws_instance_id`, `vendor_x_id`, etc. directly to the core component model for every provider.

---

## 9. Persistence Boundary

PostgreSQL is the working persistent datastore.

OpsX should persist enough information to reconstruct why an assurance result occurred:

```text
expected baseline
+
normalized observation
+
rule/configuration
+
evaluation time
=
assurance result
```

History is initially the source of truth. A separate latest/current-state representation can be added later only if performance requires it.

---

## 10. Security Boundary

MVP production integrations are read-only.

OpsX must not:

- remediate external systems,
- change production configuration,
- restart resources,
- modify SIEM/EDR/cloud settings.

Authentication/SSO and deployment remain TBD with Beyon.

See `../security/SECURITY.md`.

---

## 11. Technology Direction

Current working candidates:

- Frontend: React + Vite + TypeScript — provisional.
- Backend: NestJS + TypeScript — provisional.
- Alternative backend: FastAPI + Python if justified by Beyon standards/requirements.
- Database: PostgreSQL — working choice.
- Redis/message broker: not currently justified.

Technology choices must not alter the core architecture without deliberate review.

---

## 12. Future Growth

The architecture should allow, without requiring them now:

- additional adapters,
- EDR coverage assurance,
- collector/pipeline assurance,
- more cloud providers,
- advanced behavioral/anomaly analysis,
- engineering workflows,
- separately scaled components only when justified.

Future capability is not permission to pre-build unnecessary complexity.
