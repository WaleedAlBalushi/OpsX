# OpsX Architecture

**Status:** Implemented backend MVP architecture  
**Last Updated:** 2026-09-29

## Architectural Goal

OpsX is a self-hosted, provider-neutral operational-assurance platform for SOC / Security Engineering teams.

Core principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## Runtime Architecture

```text
User / Frontend
      |
      v
   NestJS API
      |
      v
 PostgreSQL 17
      ^
      |
    Worker
      |
      v
Connector Registry
      |
      v
Provider / Mock Connectors
      |
      v
Normalization + Resource Mapping
```

The backend is a modular monolith. API and worker are separate runtime processes built from the same backend codebase/image.

Docker Compose currently runs:

```text
postgres
migrate
api
worker
```

## First Reference Domain

Implemented reference pipeline:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Operational Errors
```

The model remains generic. Pipeline roles are represented through managed components, service relationships and metadata rather than vendor-specific tables.

## Canonical Data Path

```text
Anything external
    -> Connector / Adapter
    -> Normalized Observation or Operational Event
    -> External Resource Mapping
    -> Canonical OpsX Data
    -> Assurance / Classification / Impact
    -> API
```

Provider-specific identities are linked to canonical `ManagedComponent` records through `external_resource_mappings`.

## Connector Contract

Current capability vocabulary includes:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_OPERATIONAL_EVENTS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Not every connector needs every capability.

The mock connector is the reference implementation and runs through the same registry/runner path expected for future real connectors.

## Persistence

PostgreSQL is the system of record.

The schema is created through versioned migrations and currently includes the major domains:

- customers and environments;
- managed services and components;
- service/component/environment relationships;
- component dependencies;
- integrations and capabilities;
- external resource mappings;
- observations;
- operational events and classification rules;
- service baselines and baseline items;
- assurance rules and results;
- assurance evidence links;
- integration health;
- troubleshooting guides and steps.

See `POSTGRESQL_SCHEMA.md` for physical details.

## Worker Execution Flow

The worker performs a repeated cycle:

```text
1. load enabled integrations
2. test connector connection
3. collect and persist observations
4. collect, classify and persist operational events
5. record integration health
6. evaluate assurance rules
7. persist assurance results/evidence
```

The cycle is guarded against overlap.

## Assurance Engine

Implemented evaluators:

```text
SOURCE_FRESHNESS
INGESTION_USAGE
COMPONENT_HEALTH
```

Core states:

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

The current engine is deterministic and testable. No LLM decides health state.

## Operational Events

Normalized events are classified using deterministic rules:

```text
IGNORE
INFO
WARNING
CRITICAL
```

When an event carries an external resource identity, OpsX maps it to a managed component and exposes a dependency-impact link.

## Dependency / Impact

Dependencies are explicit directed relationships.

Example sample topology:

```text
SERVER-04 -> depends on -> COLLECTOR-01
COLLECTOR-01 -> depends on -> VPN-01
```

Impact traversal identifies downstream dependents and is protected against duplicate, self and circular relationships.

Impact is potential dependency impact, not automatic root-cause proof.

## Troubleshooting Boundary

Troubleshooting is read-only guidance:

```text
Finding
  -> guide
  -> ordered investigation steps
```

The MVP does not execute commands, scripts, remediation or production changes.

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
```

The frontend should consume these canonical responses rather than querying the database directly.

## Security Boundary

- no production secrets committed;
- local `.env` files are ignored;
- connector direction is read-only for the MVP;
- one deployment represents one organization initially;
- no autonomous remediation;
- no hosted multi-tenant control plane.

## Deliberately Deferred

Not required for the backend MVP:

- microservices;
- Redis/message broker;
- Kubernetes;
- real vendor connectors;
- authentication/SSO/RBAC;
- AI-generated health decisions;
- automatic remediation;
- hosted multi-tenant SaaS.
