# OpsX Architecture

**Status:** Working conceptual/application architecture  
**Scope:** Durable architecture boundaries. Technology-specific implementation details remain provisional unless recorded in ADRs.

## 1. Architectural Goal

OpsX must centralize operational assurance without becoming the monitoring system, SIEM, EDR platform, cloud-management platform, ticketing platform, or remediation system underneath it.

The architecture must support:

- expected customer/service baseline,
- live operational observations,
- customer and Beyon service-delivery infrastructure assurance,
- provider-neutral external integrations,
- vendor normalization into a canonical OpsX model,
- deterministic assurance,
- responsibility/ownership metadata,
- service/component dependency relationships,
- explainable impact/blast-radius queries,
- history and explainability,
- integration/data health,
- a SOC Engineering frontend,
- mock-first development,
- containerized local/demo delivery through Docker Compose.

Core integration principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

---

## 2. High-Level Architecture

```mermaid
flowchart TB
    USER["SOC Engineer"]

    subgraph OPSX["OpsX"]
        UI["Web Frontend"]
        API["Backend API"]
        WORKER["Worker / Scheduler"]
        CONNECTORS["Universal Integration / Connector Layer"]
        MAP["External Resource Mapping"]
        NORM["Canonical Normalization Layer"]
        DB[("PostgreSQL")]
        ENGINE["Deterministic Assurance Engine"]
        IMPACT["Dependency / Impact Evaluation"]
    end

    subgraph EXT["External Operational Systems"]
        BASE["Authoritative Baseline Source - TBD"]
        ING["Ingestion System - TBD"]
        SRC["Source Monitoring - TBD"]
        INFRA["Customer / Beyon Infrastructure Monitoring - TBD"]
        CLOUD["Cloud / AWS / Other Providers - TBD"]
        TICKETS["External Ticketing / Workflow - Optional Read-Only"]
    end

    USER --> UI --> API
    API --> DB

    WORKER --> CONNECTORS
    CONNECTORS --> BASE
    CONNECTORS --> ING
    CONNECTORS --> SRC
    CONNECTORS --> INFRA
    CONNECTORS --> CLOUD
    CONNECTORS --> TICKETS

    CONNECTORS --> MAP --> NORM --> DB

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

For local development/demo and final handover, the working deployment target is Docker Compose running the frontend, API, worker and PostgreSQL containers. Production hosting remains subject to Beyon requirements.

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
│   ├── core/
│   └── connectors/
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
- provider-specific connection/collection behavior behind a common connector contract,
- capability declaration so a connector implements only the operations relevant to that provider,
- mock and real connectors using the same boundary.

**Normalization**
- translate provider-specific values into canonical OpsX observations/domain structures.

**Observations**
- persistent actual-state facts with typed values and provenance.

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
2. call the appropriate connector;
3. record collection/integration health;
4. map external resources to internal components;
5. normalize provider data into canonical OpsX structures;
6. persist observations;
7. trigger or schedule assurance evaluation;
8. update or derive dependency-based impact where relevant.

Exact scheduling, concurrency and retry technology are not yet locked.

Redis/message queues are not required until a real need appears.

---

## 6. Universal Integration Boundary

OpsX must not assume all external systems use the same transport or schema.

Approved connectors may use, where appropriate:

- REST/HTTP APIs,
- cloud/provider SDKs,
- approved read-only database access,
- scheduled polling,
- webhooks,
- controlled file/import mechanisms for pilot/bootstrap use,
- future event/stream integrations only if justified.

The connector boundary is capability-based. Example conceptual capabilities include:

```text
CONNECTION_TEST
RESOURCE_DISCOVERY
OBSERVATION_COLLECTION
HEALTH_AND_ALARMS
RELATIONSHIP_DISCOVERY
TICKET_CONTEXT
INTEGRATION_HEALTH
```

Not every connector must support every capability.

After normalization, the assurance engine, impact logic and frontend must not need provider-specific knowledge.

See `../integrations/README.md` and `../decisions/ADR-0005-universal-integration-layer.md`.

---

## 7. Infrastructure Scope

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

## 8. Frontend Boundary

The frontend consumes OpsX domain/API responses.

It must not need to understand:

- CloudWatch namespace details,
- vendor source schemas,
- provider authentication,
- provider-specific error formats.

A provider change should primarily affect the connector/normalization layer, not the UI.

Frontend framework is provisional pending SSO/authentication requirements.

---

## 9. External Resource Mapping and Provenance

Provider resource identities must map to internal `ManagedComponent` records.

Example:

```text
AWS i-12345
Monitoring host-00982
        ↓
OpsX ManagedComponent COLLECTOR-02
```

A single OpsX component may therefore have several provider-specific identities.

Do not add vendor-specific identity columns such as `aws_instance_id`, `vendor_x_id`, etc. directly to the core component model for every provider.

Normalization must preserve enough provenance to explain which integration supplied an observation and when it was observed/received. Raw/provider metadata may be retained where justified, subject to data-governance and retention decisions.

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

It should also preserve enough dependency/ownership/provenance metadata to explain impact and data-source statements.

History is initially the source of truth. A separate latest/current-state representation can be added later only if performance requires it.

---

## 12. Security Boundary

MVP production integrations are read-only.

OpsX must not:

- remediate external systems,
- change production configuration,
- restart resources,
- modify SIEM/EDR/cloud settings.

Authentication/SSO and production deployment remain TBD with Beyon.

Future notification/workflow actions such as email or external ticket creation require explicit approval and separate design. They should use an outbound/action connector boundary rather than being hard-coded to one provider.

See `../security/SECURITY.md`.

---

## 13. Technology Direction

Current working candidates:

- Frontend: React + Vite + TypeScript — provisional.
- Backend: NestJS + TypeScript — provisional.
- Alternative backend: FastAPI + Python if justified by Beyon standards/requirements.
- Database: PostgreSQL — working choice.
- Local/demo orchestration: Docker Compose — working delivery target.
- Redis/message broker: not currently justified.

Technology choices must not alter the core architecture without deliberate review.

---

## 14. Future Growth

The architecture should allow, without requiring them now:

- additional connectors/transports,
- richer service dependency maps,
- baseline/configuration drift assurance,
- EDR coverage assurance,
- collector/pipeline assurance,
- more cloud providers,
- reliability/SLO-style objectives,
- approved notifications/workflows,
- connector contract/schema versioning,
- connector conformance/test tooling,
- richer audit/change history,
- advanced behavioral/anomaly analysis,
- separately scaled components only when justified.

These items are extension points, not commitments for the first implementation.

Future capability is not permission to pre-build unnecessary complexity.
