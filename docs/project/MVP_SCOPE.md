# OpsX MVP Scope

**Status:** Backend MVP implemented; frontend MVP next  
**Primary user:** SOC / Security Engineer  
**Last Updated:** 2026-09-29

## MVP Goal

Prove that OpsX can provide one reliable operational view of a managed log-delivery pipeline, detect meaningful problems, explain where they occur, preserve enough context for investigation, and remain provider-neutral.

Reference pipeline:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Operational Errors
```

## Backend MVP — Completed

The implemented backend proves:

- canonical organization/customer/environment/service/component modeling;
- generic connectors and external resource mapping;
- normalized observations and operational events;
- deterministic source freshness assurance;
- deterministic ingestion/package usage assurance;
- deterministic component operational-health assurance;
- integration health separated from customer/component health;
- operational-event classification and known-noise suppression;
- event-to-resource mapping;
- dependency/impact traversal;
- read-only troubleshooting guides;
- REST API for overview, assurance, events, integration health, impact and troubleshooting;
- PostgreSQL migrations and demo seeds;
- Docker Compose self-hosted backend runtime;
- automated unit/integration testing.

## Current Sample Scenarios

```text
SERVER-04       -> source freshness HEALTHY
SERVER-STALE    -> source freshness CRITICAL
SERVER-NODATA   -> source freshness UNKNOWN
COLLECTOR-01    -> component health HEALTHY
VPN-01          -> component health WARNING
Managed Service -> ingestion usage WARNING
```

Operational events demonstrate:

```text
KNOWN_NOISE      -> IGNORE
INDEXING_FAILURE -> CRITICAL + COLLECTOR-01 mapping + impact link
NORMAL_EVENT     -> INFO
```

## Frontend MVP — Next

The first real frontend should provide:

### 1. Operations Overview

- customer/environment/service context;
- Healthy / Warning / Critical / Unknown totals;
- active findings;
- integration-health summary.

### 2. Assurance Findings

- component/service scope;
- check type;
- finding key;
- status/confidence;
- reason;
- evaluated time;
- troubleshooting navigation.

### 3. Operational Events

- event type/code/message;
- classification/reason;
- mapped component;
- impact link where available.

### 4. Dependency / Impact

- selected component;
- direct/transitive dependent components;
- clear language that impact is potential dependency impact, not proven outage/root cause.

### 5. Troubleshooting

- finding guide;
- ordered read-only investigation steps.

## In Scope for the Overall MVP

- source/host reporting freshness;
- ingestion/package capacity visibility;
- collector health;
- transport/VPN health where observable;
- normalized operational/SIEM errors;
- known-noise suppression;
- integration/data health;
- dependency/impact visibility;
- explainable assurance;
- read-only troubleshooting;
- self-hosted deployment;
- provider-neutral connector architecture.

## Out of Scope for Initial MVP

- autonomous remediation;
- running troubleshooting commands;
- production configuration changes;
- opaque AI health/root-cause decisions;
- every SIEM/cloud/vendor connector;
- full ticket/workflow platform;
- hosted multi-tenant SaaS;
- mandatory microservices/Redis/broker/Kubernetes;
- production authentication/SSO/RBAC implementation;
- Change Management until scope is explicitly approved.

## MVP Success Criteria

The MVP is successful when a SOC/Security Engineer can:

1. open OpsX and understand the current sample pipeline state;
2. identify a healthy source, a stale source and a no-data source;
3. identify ingestion usage approaching its configured package limit;
4. see collector and VPN operational state;
5. distinguish integration-data problems from customer/component problems;
6. see meaningful operational errors without known noise dominating the view;
7. follow an event/resource into dependency impact;
8. open a read-only troubleshooting guide;
9. replace the mock connector with approved real connectors later without redesigning the core.
