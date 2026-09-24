# OpsX Architecture

**Status:** Working conceptual/application architecture  
**Scope:** Durable architecture boundaries. Technology-specific implementation details remain provisional unless recorded in ADRs.

## 1. Architectural Goal

OpsX must centralize operational assurance without becoming the monitoring system, SIEM, EDR platform, cloud-management platform, ticketing platform, or remediation system underneath it.

The architecture must support:

- expected customer/service baseline,
- live operational observations,
- customer and Beyon service-delivery infrastructure assurance,
- read-only external integrations,
- vendor normalization,
- deterministic assurance,
- responsibility/ownership metadata,
- service/component dependency relationships,
- explainable impact/blast-radius queries,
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
        IMPACT["Dependency / Impact Evaluation"]
    end

    subgraph EXT["External Operational Systems"]
        BASE["Authoritative Baseline Source - TBD"]
        ING["Ingestion System - TBD"]
        SRC["Source Monitoring - TBD"]
        INFRA["Customer / Beyon Infrastructure Monitoring - TBD"]
        TICKETS["External Ticketing / Workflow - Optional Read-Only"]
    end

    USER --> UI --> API
    API --> DB

    WORKER --> ADAPTERS
    ADAPTERS --> ING
    ADAPTERS --> SRC
    ADAPTERS --> INFRA
    ADAPTERS --> TICKETS
    ADAPTERS --> MAP --> NORM --> DB

    BASE --> DB

    DB --> ENGINE
    ENGINE --> DB
    DB --> IMPACT
    IMPACT --> DB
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
├── services/
├── baselines/
├── components/
├── dependencies/
├── integrations/
├── normalization/
├── observations/
├── assurance/
├── impact/
├── integration-health/
└── persistence/
```

Final folders depend on the selected backend framework.

### Module Responsibilities

**Customers / Environments**
- managed-customer identity,
- environment grouping,
- logical customer separation.

**Services**
- internal representation of managed/service-delivery services,
- association of customer environments and supporting components where approved.

**Baselines**
- approved expected service state,
- version/effective-state handling to be designed.

**Components**
- internal managed components independent of vendor identity,
- customer-owned, Beyon-owned, third-party or shared responsibility where known.

**Dependencies**
- explicit directional relationships between services/components,
- shared-component representation,
- validity/provenance of relationships.

**Integrations**
- vendor-specific connection/collection behavior behind adapter contracts.

**Normalization**
- translate provider-specific values into OpsX observations.

**Observations**
- persistent actual-state facts.

**Assurance**
- deterministic rules and aggregation.

**Impact**
- derive which known services/customers/components depend on an unhealthy component,
- expose blast radius without claiming unsupported root cause.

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
7. trigger or schedule assurance evaluation;
8. update or derive dependency-based impact where relevant.

Exact scheduling, concurrency and retry technology are not yet locked.

Redis/message queues are not required until a real need appears.

---

## 6. Infrastructure Scope

Infrastructure assurance includes infrastructure relevant to managed-service delivery, whether customer-owned or Beyon-owned, when Beyon is responsible for assuring it.

Potential examples include:

- AWS/cloud resources,
- collectors,
- pipelines,
- shared servers,
- gateways,
- databases,
- other service-delivery components.

OpsX should consume trusted health/metrics/alarms from existing monitoring systems rather than recreate those monitoring platforms.

---

## 7. Frontend Boundary

The frontend consumes OpsX domain/API responses.

It must not need to understand:

- CloudWatch namespace details,
- vendor source schemas,
- provider authentication,
- provider-specific error formats.

A provider change should primarily affect the adapter/normalization layer, not the UI.

Frontend framework is provisional pending SSO/authentication requirements.

---

## 8. Integration Boundary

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

External ticket/workflow data, if used in the MVP, is read-only context. OpsX does not own the ticket lifecycle.

---

## 9. External Resource Mapping

Provider resource identities must map to internal `ManagedComponent` records.

Example:

```text
AWS i-12345
Monitoring host-00982
        ↓
OpsX ManagedComponent COLLECTOR-02
```

Do not add vendor-specific identity columns such as `aws_instance_id`, `vendor_x_id`, etc. directly to the core component model for every provider.

---

## 10. Dependencies and Impact

OpsX should support explicit known relationships such as:

```text
Customer Environment
    -> Managed Service
    -> Collector / Pipeline
    -> Cloud / Infrastructure Component
```

A shared component may support multiple environments.

When such a component is unhealthy, OpsX may derive and display the known dependent customers/services.

Impact is a consequence of explicit relationships, not an automatic root-cause claim.

---

## 11. Persistence Boundary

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

It should also preserve enough dependency/ownership metadata to explain impact statements.

History is initially the source of truth. A separate latest/current-state representation can be added later only if performance requires it.

---

## 12. Security Boundary

MVP production integrations are read-only.

OpsX must not:

- remediate external systems,
- change production configuration,
- restart resources,
- modify SIEM/EDR/cloud settings.

Authentication/SSO and deployment remain TBD with Beyon.

Future notification/workflow actions such as email or external ticket creation require explicit approval and separate design. They are not permission for autonomous remediation.

See `../security/SECURITY.md`.

---

## 13. Technology Direction

Current working candidates:

- Frontend: React + Vite + TypeScript — provisional.
- Backend: NestJS + TypeScript — provisional.
- Alternative backend: FastAPI + Python if justified by Beyon standards/requirements.
- Database: PostgreSQL — working choice.
- Redis/message broker: not currently justified.

Technology choices must not alter the core architecture without deliberate review.

---

## 14. Future Growth

The architecture should allow, without requiring them now:

- additional adapters,
- richer service dependency maps,
- baseline/configuration drift assurance,
- EDR coverage assurance,
- collector/pipeline assurance,
- more cloud providers,
- reliability/SLO-style objectives,
- approved notifications/workflows,
- advanced behavioral/anomaly analysis,
- separately scaled components only when justified.

Future capability is not permission to pre-build unnecessary complexity.
