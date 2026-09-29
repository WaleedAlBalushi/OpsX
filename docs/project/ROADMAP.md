# OpsX Roadmap

**Status:** Backend MVP complete; frontend phase next  
**Last Updated:** 2026-09-29

## Phase 0 — Product / Repository Foundation

Completed:

- source-of-truth repository/docs;
- product vision and scope;
- universal connector principle;
- organization-neutral/self-hosted direction;
- first SOC Engineering reference domain;
- initial prototype and architecture decisions.

## Phase 1 — Technical Design

Completed:

- PostgreSQL physical schema;
- canonical customer/environment/service/component model;
- dependency model;
- integration + capability model;
- external resource mapping;
- observations;
- operational events;
- baselines;
- assurance rules/results;
- integration health;
- troubleshooting guide model;
- API/runtime architecture.

## Phase 2 — Backend Technical Foundation

Completed:

- NestJS + TypeScript backend;
- API and worker entry points;
- PostgreSQL 17 development/runtime target;
- migration runner;
- connector contract and registry;
- mock connector;
- observation normalization/persistence;
- operational-event normalization/classification;
- integration-health persistence;
- Dockerfile and Docker Compose.

## Phase 3 — Backend Assurance MVP

Completed deterministic checks:

- source freshness;
- ingestion/package usage;
- component operational health;
- integration failure behavior;
- operational-event classification;
- known-noise suppression;
- resource/event mapping;
- dependency impact;
- troubleshooting guides.

Completed API routes:

```text
/health
/overview
/assurance
/operational-events
/integration-health
/impact/:componentId
/troubleshooting/:findingKey
```

Completed backend hardening:

- UUID validation;
- not-found handling;
- customer context fallback through environment;
- cycle/self-safe dependency traversal;
- removal of temporary connector scripts;
- production TypeScript build;
- Docker runtime validation.

Testing milestone:

```text
30 automated tests passing
```

## Phase 4 — Operational Frontend — NEXT

Build the real frontend against the backend API.

First screens/features:

1. overview dashboard;
2. assurance findings list/detail;
3. operational events;
4. integration health;
5. troubleshooting guide view;
6. dependency/impact view;
7. basic navigation and error/loading states.

Exit criteria:

- engineer can investigate the sample scenarios without database access;
- frontend uses canonical API responses;
- Healthy/Warning/Critical/Unknown and confidence are clearly distinguished;
- operational-event noise suppression and mapped impact are visible;
- troubleshooting remains read-only.

## Phase 5 — First Real Connectors

After approved access/data sources are confirmed:

- select first SIEM/indexer connector;
- select source/collector/monitoring integrations;
- confirm ingestion/license telemetry source;
- confirm VPN/transport telemetry source;
- use read-only permissions;
- replace mock data without changing core domain design.

Possible examples include Splunk, Microsoft Sentinel, AWS, or organization-specific monitoring platforms, but none are hard-coded requirements.

## Phase 6 — Pilot Hardening

Before a real internal pilot:

- authentication/SSO/RBAC design and implementation;
- production secret management;
- TLS/reverse proxy/deployment guidance;
- real connector timeout/auth/rate-limit handling;
- per-capability integration health where needed;
- observation-age policies for all relevant telemetry;
- pagination/filtering for larger datasets;
- CI automation;
- security/dependency scanning;
- backup/recovery procedure;
- retention policy;
- operational logging/metrics.

## Phase 7 — Handover / Internal Delivery

Target outcome:

```text
clone repository
configure secrets/environment
start approved deployment
run migrations
configure/load expected state
configure connectors
open frontend
investigate operational assurance
```

Deliverables:

- frontend;
- API/worker/PostgreSQL runtime;
- Docker/self-hosted guidance;
- real connector docs;
- mock/demo configuration;
- tests;
- known limitations;
- production/pilot checklist.

## Later / Explicitly Deferred

- hosted multi-tenant SaaS;
- microservices migration without demonstrated need;
- Kubernetes-specific design;
- autonomous remediation;
- command execution;
- full workflow/ticketing system;
- AI-generated authoritative health decisions;
- Change Management unless explicitly approved into scope.
