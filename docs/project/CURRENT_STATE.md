# OpsX Current State

**Last Updated:** 2026-09-30  
**Current Phase:** Backend MVP complete; new frontend design pending.

## Product Position

OpsX is a **self-hosted, organization-neutral operational-assurance platform for SOC / Security Engineering teams**.

Beyon Cyber is the first reference environment and design-validation context, not a hard-coded product dependency.

One deployment represents one organization initially. Hosted multi-tenant SaaS is not part of the current MVP.

Core principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## First Reference Domain

The first implemented domain is managed log-pipeline assurance:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Operational Errors
```

The design stays generic: these are canonical component and pipeline-stage roles, not vendor-specific classes.

## Backend MVP Status

The backend MVP is implemented and running through the real architecture.

Completed capabilities:

- NestJS + TypeScript API runtime;
- independent worker runtime from the same backend codebase;
- PostgreSQL 17 persistence;
- eight versioned SQL migrations;
- generic integration/connector contract;
- mock connector using the same runtime path intended for real connectors;
- external-resource mapping to canonical managed components;
- normalized observations;
- normalized operational events;
- integration-health persistence;
- deterministic operational-event classification;
- source freshness assurance;
- ingestion/package usage assurance;
- component operational-health assurance;
- dependency/impact traversal;
- read-only troubleshooting guides;
- overview, assurance, event, integration-health, impact and troubleshooting APIs;
- UUID validation and not-found handling on applicable routes;
- Docker Compose deployment for PostgreSQL, migrations, API and worker;
- repeatable mock/demo seed data;
- automated unit and backend integration tests;
- customer/environment/service/component context in assurance responses;
- cycle-safe dependency traversal.

## Verified Assurance Scenarios

The current mock/demo dataset proves multiple states at the same time:

```text
SERVER-04       SOURCE_FRESHNESS   HEALTHY
SERVER-STALE    SOURCE_FRESHNESS   CRITICAL
SERVER-NODATA   SOURCE_FRESHNESS   UNKNOWN
COLLECTOR-01    COMPONENT_HEALTH   HEALTHY
VPN-01          COMPONENT_HEALTH   WARNING
Managed Service INGESTION_USAGE    WARNING
```

This demonstrates the core rule:

```text
NO DATA != HEALTHY
```

and preserves assurance status separately from confidence.

## Operational Event Flow

Implemented flow:

```text
External Platform Event
    -> Connector
    -> NormalizedOperationalEvent
    -> Deterministic Classification
    -> Resource Mapping
    -> Operational Event Persistence
    -> Impact Link
```

Current mock examples:

- `KNOWN_NOISE` -> `IGNORE`;
- `INDEXING_FAILURE` -> `CRITICAL` and mapped to `COLLECTOR-01`;
- unmatched normal event -> `INFO`.

A mapped event can expose an `/impact/:componentId` link. Impact means **known dependent components may be affected**; it is not an automatic root-cause or outage claim.

## Dependency / Impact

The current sample topology includes:

```text
SERVER-04 depends on COLLECTOR-01
COLLECTOR-01 depends on VPN-01
```

Therefore a VPN impact query can return both the collector and source as dependent components.

Traversal is protected against duplicate, self and circular relationships.

## Troubleshooting

The MVP includes read-only troubleshooting guides for:

- source not reporting;
- ingestion capacity warning;
- infrastructure component health.

The API returns guidance only. OpsX does not execute remediation commands or change production systems.

## Current API

Implemented read endpoints:

```text
GET /health
GET /overview
GET /assurance
GET /operational-events
GET /integration-health
GET /impact/:componentId
GET /troubleshooting/:findingKey
```

See `docs/api/API.md`.

## Test Status

Current automated suite: **30 passing tests**.

Coverage includes:

- source freshness logic;
- ingestion usage logic;
- component health logic;
- operational-event classification;
- dependency-impact traversal including cycles/self-dependencies;
- backend integration tests against PostgreSQL and Nest application routes.

See `docs/testing/TESTING.md`.

## Deployment Status

Docker Compose now runs:

```text
postgres
migrate
api
worker
```

The migration container exits successfully after applying pending migrations. The API and worker run as separate containers from the same backend image. PostgreSQL uses a persistent Docker volume.

See `docs/deployment/DEPLOYMENT.md`.

## Important Current Boundaries

The backend MVP intentionally remains:

- read-only toward external/production systems;
- deterministic for assurance decisions;
- provider-neutral;
- organization-neutral;
- modular-monolith based;
- PostgreSQL backed;
- self-hosted first.

Not implemented as backend-MVP blockers:

- real Splunk/Sentinel/AWS/vendor connectors;
- authentication/SSO/RBAC;
- frontend production application;
- autonomous remediation;
- command execution;
- AI/LLM health-state decisions;
- multi-tenant SaaS;
- Redis/message broker/microservices/Kubernetes.

## Known Follow-Up Improvements

These are improvements, not blockers for the completed backend MVP:

- add observation-age handling to ingestion/component-health telemetry beyond current source-freshness logic;
- make integration-health reporting more granular per connector capability;
- add pagination/filtering where event/history volume requires it;
- introduce real connector credentials/read-only access after SOC Engineering approval;
- add authentication/authorization before production user access;
- add CI automation and stronger production secret-management guidance;
- decide whether Change Management becomes an approved product scope item after SOC Engineering feedback.

## Prototype Removal — 2026-09-30

The old static `prototype/` folder was removed at the project owner's request because it did not match the intended OpsX workflow. The replacement frontend will be designed from scratch around customer/service pipelines and expected-vs-actual assurance. Backend code is unchanged.

## Next Exact Task

Agree on the new frontend screens and layout before coding. Then build the real frontend against the existing backend API.

The frontend should first implement:

1. operations overview;
2. assurance findings;
3. operational events;
4. integration health;
5. issue/troubleshooting detail;
6. dependency/impact visualization.

Do not redesign the backend core merely to create the UI. Use the canonical API and only extend it when a real frontend requirement demonstrates a gap.
