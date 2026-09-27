# OpsX Architecture

**Status:** Working application architecture

## Architectural Goal

OpsX is a self-hosted operational-assurance platform. The core must remain organization-neutral and provider-neutral.

It must support:

- expected state / baseline;
- live operational observations;
- universal connectors;
- canonical normalization;
- deterministic assurance;
- dependency/impact relationships;
- integration/data health;
- read-only troubleshooting context;
- Docker-based self-hosted delivery.

Core principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## High-Level Architecture

```mermaid
flowchart TB
    USER["SOC / Security Engineer"]

    subgraph OPSX["OpsX"]
        UI["Web Frontend"]
        API["Backend API"]
        WORKER["Worker / Scheduler"]
        CONNECTORS["Universal Connector Layer"]
        MAP["External Resource Mapping"]
        NORM["Normalization"]
        DB[("PostgreSQL")]
        ENGINE["Assurance Engine"]
        IMPACT["Dependency / Impact"]
        GUIDE["Troubleshooting / Runbook Context"]
    end

    subgraph EXT["Organization Systems"]
        BASE["Baseline / Inventory"]
        SRC["Source / Host Data"]
        COL["Collector / Monitoring"]
        NET["Transport / VPN Monitoring"]
        SIEM["SIEM / Indexer"]
        OTHER["Other Approved Systems"]
    end

    USER --> UI --> API --> DB
    WORKER --> CONNECTORS
    CONNECTORS --> BASE
    CONNECTORS --> SRC
    CONNECTORS --> COL
    CONNECTORS --> NET
    CONNECTORS --> SIEM
    CONNECTORS --> OTHER
    CONNECTORS --> MAP --> NORM --> DB
    DB --> ENGINE --> DB
    DB --> IMPACT
    DB --> GUIDE
```

## Runtime Shape

```text
frontend
api
worker
postgres
```

- API and worker use the same backend codebase/image with different commands.
- PostgreSQL is the primary datastore.
- Docker Compose is the local/demo/self-hosted target.
- No microservices, Redis, broker or Kubernetes until a demonstrated requirement exists.

## First Reference Domain — Log Pipeline

The first concrete domain is:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing
```

The domain model must be generic enough that these are component/service roles, not hard-coded vendor classes.

Examples of observations:

- last event time;
- source reporting state;
- ingestion volume;
- license/capacity state;
- collector health;
- VPN/transport health;
- SIEM/indexer errors;
- operational error events.

## Backend Modules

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
├── errors/
├── assurance/
├── impact/
├── troubleshooting/
├── integration-health/
└── persistence/
```

## Universal Connector Boundary

A connector may support only relevant capabilities:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Transport may be REST, SDK, read-only database access, polling, webhook, controlled import or another approved method.

After normalization, assurance/UI code must not need provider-specific schemas.

## External Resource Mapping

External IDs map to internal `ManagedComponent` records.

```text
Provider A host-00982
Provider B resource-123
        ↓
OpsX ManagedComponent COLLECTOR-02
```

Do not add one-off vendor ID columns to core tables.

## Assurance Boundary

Assurance must be deterministic, explainable, configurable and testable.

Core rules:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
```

Operational-error classification should initially use configurable deterministic rules, including known-noise suppression.

## Troubleshooting Boundary

The first troubleshooting capability is read-only guidance/context:

```text
Finding
  -> recommended checks
  -> related pipeline stages
  -> related observations/errors
  -> approved runbook/command references
```

OpsX does not execute remediation in the initial MVP.

## Dependency / Impact

Known relationships may represent:

```text
Source -> Collector -> Transport -> SIEM/Indexer
```

Impact is derived from explicit relationships. It must not claim unsupported root cause.

## Security Boundary

Initial production integrations are read-only.

Secrets live in secure runtime configuration/secret references, not normal records or repository files.

One deployment represents one organization initially; hosted multi-tenant SaaS is out of scope.

## Working Technology Direction

- React + Vite + TypeScript frontend
- NestJS + TypeScript backend
- PostgreSQL
- Docker Compose

These remain deliberate working choices, not permission to hard-code organization/vendor assumptions.
