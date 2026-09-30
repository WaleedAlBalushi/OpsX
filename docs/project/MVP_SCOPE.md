# OpsX MVP Scope

**Status:** Core operational-assurance MVP implemented; frontend demo complete; real integrations and production hardening next  
**Primary user:** SOC / Security Engineer  
**Last Updated:** 2026-09-30

## MVP Goal

Prove that OpsX can provide one reliable operational view of a managed log-delivery pipeline, detect meaningful problems, explain where they occur, preserve investigation context, show known dependency impact, and remain provider-neutral.

Reference pipeline:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Processing
```

## Core MVP — Implemented

The current implementation proves:

- canonical customer/environment/service/component modeling;
- generic connectors and external-resource mapping;
- normalized typed observations and operational events;
- deterministic source-freshness assurance;
- deterministic ingestion/package usage assurance;
- deterministic component-health assurance;
- integration health separated from component/customer health;
- known-noise suppression;
- dependency/impact traversal;
- topology visualization;
- read-only troubleshooting;
- PostgreSQL persistence;
- Docker Compose runtime;
- React/Vite/TypeScript operational frontend;
- Active Issues investigation flow;
- operational activity timeline;
- ingestion/license visualization;
- direct component investigation from dashboard findings;
- automated unit/integration tests;
- simplified `opsx.sh` local management script.

## Current Demo Scenarios

```text
SERVER-04        -> HEALTHY
SERVER-STALE     -> CRITICAL
SERVER-NODATA    -> UNKNOWN
COLLECTOR-01     -> HEALTHY
VPN-01           -> WARNING
SIEM-01          -> CRITICAL
PROCESSOR-01     -> HEALTHY
Managed Service  -> INGESTION WARNING (18/20 GB/day)
```

Operational events:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL + SIEM-01 mapping + impact link
NORMAL_EVENT      -> INFO
```

## Frontend MVP — Implemented

### Operations Overview

- assurance summary cards;
- service/customer context;
- health distribution;
- pipeline overview;
- integration health;
- ingestion/license gauge.

### Active Issues

- Critical / Warning / Unknown prioritization;
- expected vs actual evidence;
- related operational events;
- dependency exposure;
- direct Investigate navigation.

### Service Investigation

- topology grouped by pipeline stage;
- selected component state;
- current findings;
- related events;
- dependency impact;
- troubleshooting guidance;
- service-level checks.

### Operational Activity

- latest non-healthy assurance findings;
- latest relevant operational events;
- known noise excluded from the default timeline.

## Change Approval — Proposed Extension

A management-oriented Change Approval prototype has been added after feedback that approval is more useful than reporting alone.

Current flow:

```text
Change Request
    -> Impact Review
    -> Approval Decision
```

The frontend currently supports:

- target component selection;
- planned window;
- owner/team;
- expected impact;
- automatic dependency-impact review using OpsX data;
- current operational-state review;
- Approve / Reject / Request Changes demo decisions.

This extension is **not yet part of the persisted backend MVP**. It remains a frontend prototype until SOC Engineering confirms workflow ownership, roles, persistence and integration requirements.

## In Scope for Current MVP

- source/host reporting freshness;
- ingestion/package capacity visibility;
- collector health;
- transport/VPN health where observable;
- SIEM/indexer health;
- processing-stage health;
- operational/SIEM error normalization;
- known-noise suppression;
- integration/data health;
- dependency/impact visibility;
- topology visualization;
- explainable assurance;
- read-only troubleshooting;
- self-hosted deployment;
- provider-neutral connector architecture;
- mock-first demo environment;
- operational frontend.

## Out of Scope for Current Production Boundary

- autonomous remediation;
- running troubleshooting commands;
- production configuration changes;
- opaque AI health/root-cause decisions;
- every SIEM/cloud/vendor connector;
- hosted multi-tenant SaaS;
- mandatory microservices/Redis/Kubernetes;
- production authentication/SSO/RBAC;
- persistent Change Approval backend until explicitly confirmed;
- replacing enterprise ITSM platforms.

## MVP Success Criteria

The MVP is successful when a SOC/Security Engineer can:

1. open OpsX and understand the current service state;
2. identify healthy, stale and no-data sources;
3. identify ingestion usage approaching its configured package limit;
4. identify collector, VPN, SIEM and processing states;
5. distinguish integration-data problems from component problems;
6. see important operational events without known noise dominating the view;
7. understand service topology and dependency exposure;
8. investigate an issue directly from the dashboard;
9. see expected vs actual evidence and troubleshooting guidance;
10. replace mock integrations with approved real connectors later without redesigning the core.

## Next Scope Decision

The next major scope decision is whether the Change Approval prototype becomes a persisted, authenticated OpsX capability after SOC Engineering review.