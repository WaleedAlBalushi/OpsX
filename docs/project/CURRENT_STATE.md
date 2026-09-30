# OpsX Current State

**Last Updated:** 2026-09-30  
**Current Phase:** Working end-to-end MVP demo with operational dashboard, service topology, investigation workflow, dependency impact, and a proposed Change Approval extension.

## Product Position

OpsX is a self-hosted, organization-neutral operational-assurance platform for SOC / Security Engineering teams.

Beyon Cyber is the first reference environment and validation context, not a hard-coded product dependency.

Core principle:

> New technology should normally require a new connector and mapping, not a redesign of OpsX.

OpsX does not replace the SIEM, monitoring tools, cloud platforms, EDR, or ITSM. It sits above them as an operational-assurance layer.

## Reference Service

Current demo service: **Managed Log Delivery**.

```text
Source / Host
  -> Collector
  -> Transport / VPN
  -> SIEM / Indexer
  -> Processing
```

Current demo components:

- SERVER-04
- SERVER-STALE
- SERVER-NODATA
- COLLECTOR-01
- VPN-01
- SIEM-01
- PROCESSOR-01

## Current Assurance Scenarios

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

Current ingestion demo:

```text
Actual: 18 GB/day
Limit: 20 GB/day
Utilization: 90%
Status: WARNING
```

Operational-event examples:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL -> SIEM-01
NORMAL_EVENT      -> INFO
```

Core safety rules remain:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

## Backend Status

Implemented:

- NestJS + TypeScript API;
- independent worker runtime;
- PostgreSQL 17;
- versioned migrations;
- generic connector contract and mock connector;
- external-resource mapping;
- normalized observations and operational events;
- integration-health persistence;
- deterministic event classification;
- source freshness, ingestion usage, and component-health assurance;
- dependency/impact traversal;
- topology endpoint;
- read-only troubleshooting;
- Docker Compose runtime;
- automated unit and backend integration tests.

## Current API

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

## Frontend Status

React + Vite + TypeScript frontend is implemented and connected to the real OpsX API.

Current UI includes:

- overview and assurance counts;
- dashboard insight diagrams;
- pipeline visualization;
- ingestion/license gauge;
- integration-health view;
- Active Issues investigation queue;
- recent operational activity timeline;
- customer/service cards;
- service topology view;
- direct component investigation;
- expected-vs-actual evidence;
- related events;
- dependency impact;
- troubleshooting guidance;
- responsive multi-column dashboard layout.

## Change Approval Extension

SOC Engineering feedback indicated the management requirement is more useful for **approval** than simple reporting.

A proposed 3-step frontend workflow is implemented:

```text
1. Change Request
2. Operational Impact Review
3. Management Approval
```

It captures title, owner/team, target component, planned window, and expected impact. OpsX then reuses current assurance data and `/impact/:componentId` to show modeled exposure before a management decision.

Demo decisions:

```text
APPROVED
REJECTED
REQUESTED_CHANGES
```

Important boundary: this is currently a **frontend prototype only**. Approval decisions are not yet stored in PostgreSQL and there is no authenticated approver identity, RBAC, audit-history backend, or ITSM integration.

Approved-change context must never hide existing assurance findings or turn an unhealthy state into Healthy.

## OpsX Manager

Root-level `opsx.sh` now provides simplified platform operations.

Supported commands:

```text
./opsx.sh
./opsx.sh start
./opsx.sh restart
./opsx.sh stop
./opsx.sh status
./opsx.sh logs
./opsx.sh test
./opsx.sh rebuild
./opsx.sh open
```

The script manages Docker backend services plus the local Vite frontend, performs health checks, exposes logs, runs build/tests, and preserves the PostgreSQL Docker volume during normal stop/restart.

## Testing

Backend suite: **30 automated tests** across unit and PostgreSQL-backed integration tests.

The mapped operational-event integration test now expects `INDEXING_FAILURE` on `SIEM-01`.

Frontend production build is verified through TypeScript and Vite.

## Current Boundaries

Not production-ready yet:

- real Splunk/Sentinel/AWS/vendor connectors;
- production SSO/authentication/RBAC;
- persistent Change Approval backend;
- autonomous remediation or production write actions;
- AI/LLM health-state decisions;
- hosted multi-tenant SaaS;
- unnecessary microservices/Redis/Kubernetes.

## Next Practical Work

1. demonstrate the completed MVP to SOC Engineering;
2. validate real data sources and read-only access;
3. validate topology and shared-component mappings;
4. confirm the Change Approval workflow and approver roles;
5. decide whether Change Approval moves from prototype to official persisted scope;
6. select the first real connector;
7. add authentication, production security, retention, backup and deployment hardening before pilot use.
