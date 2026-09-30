# OpsX Architecture

**Status:** Implemented core MVP architecture with operational frontend  
**Last Updated:** 2026-09-30

## Architectural Goal

OpsX is a self-hosted, provider-neutral operational-assurance platform for SOC / Security Engineering teams.

Core principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## Runtime Architecture

```text
User
  |
  v
React + Vite Frontend
  |
  v
NestJS API
  |
  v
PostgreSQL 17
  ^
  |
Worker / Scheduler
  |
  v
Connector Registry
  |
  v
Mock / Future Real Connectors
  |
  v
Normalization + Resource Mapping
```

The backend remains a modular monolith. API and worker are separate runtime processes built from the same backend codebase/image.

Docker Compose currently runs:

```text
postgres
migrate
api
worker
```

The frontend currently runs separately through Vite for the MVP/demo workflow.

## First Reference Domain

Implemented reference pipeline:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Processing
```

Current demo chain:

```text
SERVER-04 / SERVER-STALE / SERVER-NODATA
    -> COLLECTOR-01
    -> VPN-01
    -> SIEM-01
    -> PROCESSOR-01
```

The model remains generic. Pipeline stages are canonical roles rather than vendor-specific classes.

## Canonical Data Path

```text
External System
    -> Connector
    -> Normalization
    -> External Resource Mapping
    -> Canonical Observation / Operational Event
    -> Assurance / Classification / Impact
    -> API
    -> Frontend
```

Provider-specific identities are linked to canonical `ManagedComponent` records through `external_resource_mappings`.

## Connector Contract

Capability vocabulary includes:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_OPERATIONAL_EVENTS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

The mock connector is the reference implementation and uses the same registry/runner path intended for real connectors.

## Persistence

PostgreSQL is the system of record for the implemented backend domains:

- customers and environments;
- managed services and components;
- service/component relationships;
- component dependencies;
- integrations and capabilities;
- external resource mappings;
- observations;
- operational events and classification rules;
- service baselines and baseline items;
- assurance rules/results;
- assurance evidence links;
- integration health;
- troubleshooting guides and steps.

## Worker Execution Flow

```text
1. load enabled integrations
2. test connector connection
3. collect/persist observations
4. collect/classify/persist operational events
5. record integration health
6. evaluate assurance rules
7. persist results/evidence
```

The worker starts a cycle at startup and repeats on the configured interval.

## Assurance Engine

Implemented evaluators:

```text
SOURCE_FRESHNESS
INGESTION_USAGE
COMPONENT_HEALTH
```

Assurance states:

```text
HEALTHY
WARNING
CRITICAL
UNKNOWN
```

Confidence is separate from status.

Core safety rules:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

The assurance engine is deterministic and testable. No LLM decides health state.

## Operational Events

Normalized operational events use deterministic classification:

```text
IGNORE
INFO
WARNING
CRITICAL
```

Current demo mapping:

```text
INDEXING_FAILURE -> SIEM-01 -> CRITICAL
KNOWN_NOISE      -> IGNORE
```

Mapped events can expose dependency-impact links.

## Dependency / Impact

Dependencies are explicit directed relationships.

Current demo relationships include:

```text
SERVER-*       -> COLLECTOR-01
COLLECTOR-01   -> VPN-01
VPN-01         -> SIEM-01
SIEM-01        -> PROCESSOR-01
```

Impact traversal finds direct/transitive dependents and is cycle-safe.

Impact means potential modeled exposure, not automatic root-cause proof.

## Topology API and Frontend

The backend exposes:

```text
GET /topology/:environmentId/:serviceId
```

The frontend uses topology plus assurance data to render the service pipeline and investigate components by stage.

The topology API describes relationships; assurance is evaluated independently.

## Frontend Architecture

Current frontend structure is component-based React + TypeScript.

Key implemented UI capabilities:

- overview dashboard;
- dashboard insights;
- ingestion gauge;
- Active Issues queue;
- operational timeline;
- service investigation/topology;
- operational-event context;
- impact context;
- Change Approval prototype.

The frontend communicates through `/api` requests routed to the NestJS API and does not read PostgreSQL directly.

## Change Approval Architecture Boundary

The current Change Approval flow is intentionally a frontend prototype that reuses existing read APIs:

```text
GET /assurance
GET /impact/:componentId
```

No change tables, approval repository, write controllers, authentication or audit model are implemented yet.

If SOC Engineering accepts the workflow, the next architecture step should introduce a dedicated backend module, likely covering:

```text
changes
change targets
approval decisions
approval history/audit
```

This should remain inside the modular monolith unless scale/operational evidence justifies otherwise.

OpsX should not attempt to replace a full ITSM platform; integration with an authoritative ITSM may be preferable depending on confirmed requirements.

## Troubleshooting Boundary

Troubleshooting remains read-only guidance:

```text
Finding -> Guide -> Ordered Checks
```

The current platform does not execute remediation commands or production changes.

## API Boundary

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

## Local Operator Layer

Root-level `opsx.sh` wraps local/demo operational actions around Docker Compose and the Vite frontend.

It is an operator convenience layer, not part of the application domain architecture.

## Security Boundary

- no production secrets committed;
- local `.env` files ignored;
- external connector direction remains read-only for MVP;
- one deployment represents one organization initially;
- no autonomous remediation;
- no hosted multi-tenant control plane;
- Change Approval is not production-authoritative without authentication/RBAC/audit persistence.

## Deliberately Deferred

- microservices;
- Redis/message broker;
- Kubernetes;
- real vendor connectors;
- production authentication/SSO/RBAC;
- persisted change-approval backend until workflow approval;
- AI-generated health decisions;
- automatic remediation;
- hosted multi-tenant SaaS.
