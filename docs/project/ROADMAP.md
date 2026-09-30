# OpsX Roadmap

**Status:** Core MVP demo implemented; real integrations and pilot hardening next  
**Last Updated:** 2026-09-30

## Phase 0 — Product / Repository Foundation

Completed:

- source-of-truth repository/docs;
- product vision and scope;
- provider-neutral/self-hosted direction;
- universal connector principle;
- first SOC Engineering reference domain;
- architecture decisions and documentation foundation.

## Phase 1 — Technical Design

Completed:

- PostgreSQL physical schema;
- canonical customer/environment/service/component model;
- component dependency model;
- integration and capability model;
- external resource mapping;
- observations;
- operational events;
- baselines;
- assurance rules/results;
- integration health;
- troubleshooting model;
- API/runtime architecture.

## Phase 2 — Backend Technical Foundation

Completed:

- NestJS + TypeScript backend;
- API and worker entry points;
- PostgreSQL 17;
- migration runner;
- connector contract and registry;
- mock connector;
- observation normalization/persistence;
- operational-event normalization/classification;
- integration-health persistence;
- Dockerfile and Docker Compose.

## Phase 3 — Assurance MVP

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

Implemented read APIs:

```text
/health
/overview
/assurance
/operational-events
/integration-health
/impact/:componentId
/troubleshooting/:findingKey
/topology/:environmentId/:serviceId
```

Testing milestone:

```text
30 automated backend tests
```

## Phase 4 — Operational Frontend — COMPLETED FOR DEMO

Implemented:

- overview dashboard;
- assurance summary cards;
- dashboard insight diagrams;
- ingestion/license gauge;
- integration-health visualization;
- pipeline visualization;
- Active Issues queue;
- operational activity timeline;
- service cards;
- service topology/investigation view;
- direct component investigation;
- expected vs actual evidence;
- related events;
- impact context;
- troubleshooting guidance;
- responsive multi-column design.

Exit criteria achieved for the mock/demo environment:

- engineer can investigate sample scenarios without database access;
- frontend uses canonical API responses;
- Healthy/Warning/Critical/Unknown are clearly distinguished;
- known-noise suppression is visible in behavior;
- topology and impact are explorable;
- troubleshooting remains read-only.

## Phase 4A — Management Change Approval Prototype — ACTIVE REVIEW

A frontend prototype now demonstrates:

```text
Change Request
    -> Impact Review
    -> Approve / Reject / Request Changes
```

Current prototype reuses OpsX dependency-impact and assurance data to support a more informed management decision.

Before moving this into the core backend, confirm:

- whether this is official OpsX scope;
- who can submit;
- who can approve;
- whether multiple approval levels are required;
- where authoritative change records should live;
- whether OpsX owns the change or integrates with ITSM;
- audit/history requirements;
- notification requirements;
- whether approved changes should only add context or affect other workflow behavior.

## Phase 5 — First Real Connectors — NEXT

After approved access/data sources are confirmed:

- select first SIEM/indexer connector;
- select source/collector/monitoring integrations;
- confirm ingestion/license telemetry source;
- confirm VPN/transport telemetry source;
- confirm dependency/topology source;
- use read-only permissions;
- replace mock data without changing the core domain design.

Possible examples include Splunk, Microsoft Sentinel, AWS, or organization-specific monitoring platforms, but none are hard-coded requirements.

## Phase 6 — Pilot Hardening

Before a real internal pilot:

- authentication/SSO/RBAC;
- production secret management;
- TLS/reverse proxy deployment;
- connector timeout/auth/rate-limit handling;
- observation-age policies;
- pagination/filtering for larger datasets;
- CI automation;
- security/dependency scanning;
- backup/recovery procedure;
- retention policy;
- operational logging/metrics;
- production frontend packaging;
- approval persistence/audit controls if Change Approval is accepted.

## Phase 7 — Handover / Internal Delivery

Target outcome:

```text
clone repository
configure environment/secrets
start OpsX
run migrations
configure/load expected state
configure connectors
open frontend
investigate assurance
```

The root `opsx.sh` script now simplifies local/demo management through start/restart/stop/status/logs/test/rebuild/open commands.

Deliverables:

- frontend;
- API/worker/PostgreSQL runtime;
- self-hosted guidance;
- real connector docs;
- mock/demo configuration;
- tests;
- known limitations;
- production/pilot checklist;
- approved management workflow documentation if Change Approval enters scope.

## Explicitly Deferred Unless Approved

- hosted multi-tenant SaaS;
- microservices migration without demonstrated need;
- Kubernetes-specific design;
- autonomous remediation;
- command execution;
- full ITSM/ticketing replacement;
- AI-generated authoritative health decisions.
