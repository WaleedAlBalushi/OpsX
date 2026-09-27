# OpsX Current State

**Last Updated:** 2026-09-27

## Current Phase

PDR / Technical Foundation transitioning into real implementation planning.

A mock-data-only clickable prototype exists under `prototype/`.

## Current Product Direction

OpsX is now defined as a **self-hosted, organization-neutral operational-assurance platform**.

Beyon Cyber is the first reference use case, not a hard-coded platform dependency.

One deployment represents one organization initially. Hosted multi-tenant SaaS is not required.

The platform remains provider-neutral:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## New Confirmed SOC Engineering Findings

A SOC Engineering meeting on 2026-09-27 established the first real reference workflow:

```text
Customer / Managed Sources
Linux / Windows / Routers / Switches / Network Devices / Cloud Apps
        ↓
     Collector
        ↓
 Transport / VPN
        ↓
  SIEM / Indexer
Splunk / Sentinel / other systems
        ↓
Internal Processing / Filtering
```

Important problems specifically highlighted:

- license / ingestion issues;
- SIEM errors;
- host/source not reporting;
- operational errors where some noise can be ignored and important errors need attention.

See `SOC_ENGINEERING_FINDINGS_2026-09-27.md`.

## First Reference Domain

The first implementation will focus on **end-to-end managed log-pipeline assurance** while preserving a generic core.

Primary stages:

- source/host;
- collector;
- transport/VPN;
- SIEM/indexer;
- internal processing/error signals.

## Current MVP

The MVP should prove:

- host/source reporting freshness;
- ingestion/license/capacity assurance;
- collector/pipeline health where observable;
- transport/VPN health where observable;
- SIEM/indexer operational health;
- deterministic operational-error classification / known-noise suppression;
- integration/data health;
- explainable findings;
- recent history;
- guided read-only troubleshooting context;
- dependency/impact where explicit relationships are known.

The MVP remains read-only. No autonomous remediation or production configuration changes.

## Architecture Decisions

Current accepted direction:

- self-hosted organization-neutral core;
- universal connector/adapter layer;
- canonical normalization before assurance logic;
- modular-monolith backend;
- separate frontend;
- backend API and worker as separate processes from the same backend codebase;
- PostgreSQL primary datastore;
- deterministic/explainable assurance;
- integration health separate from service/component health;
- Docker Compose local/demo/self-hosted target;
- no microservices, Redis, broker or Kubernetes without demonstrated need.

Relevant ADRs:

- ADR-0001 initial application architecture
- ADR-0002 PostgreSQL primary datastore
- ADR-0003 deterministic assurance
- ADR-0004 mock-first/read-only integrations
- ADR-0005 universal integration layer
- ADR-0006 self-hosted organization-neutral platform
- ADR-0007 log-pipeline assurance first reference domain

## Technology Direction

Working production direction:

- Frontend: React + Vite + TypeScript
- Backend: NestJS + TypeScript
- Database: PostgreSQL
- Local/self-hosted orchestration: Docker Compose

The static `prototype/` does not define the production frontend stack.

## Still Unknown / Configurable

Important details still require confirmation or real connector work:

- authoritative expected-state/baseline source;
- exact SIEM/indexer access methods;
- exact collector technologies/interfaces;
- VPN/transport health source;
- ingestion/license data source;
- operational-error log source/schema;
- known benign vs actionable error catalogue;
- real thresholds/freshness expectations;
- credentials/read-only access;
- pilot environment / real data;
- organization-specific SSO and production hosting.

These must not block the generic/mock-first build.

## Current Work

The product direction and first real operational domain are now sufficiently clear to begin the real technical foundation.

## Next Exact Task

Update the physical data/schema design around the confirmed log-pipeline reference domain, then initialize the real application foundation.

The detailed model must support at minimum:

- Customer / Environment / ManagedService;
- ManagedComponent with generic component/pipeline-stage typing;
- dependencies representing Source -> Collector -> Transport -> SIEM/Indexer;
- ServiceBaseline / BaselineItem;
- Integration / connector capability;
- ExternalResourceMapping;
- normalized Observation;
- operational error observations/classification rules;
- AssuranceRule / AssuranceResult;
- IntegrationHealth;
- guided troubleshooting/runbook references without execution capability.

Then:

1. finalize PostgreSQL tables/constraints/indexes;
2. initialize backend + PostgreSQL;
3. implement mock connectors for the log-pipeline scenarios;
4. introduce Docker Compose early;
5. build the first assurance checks.

## End-of-Session Rule

For meaningful sessions:

1. update authoritative docs;
2. record significant decisions in ADRs;
3. update open questions;
4. add progress history for meaningful milestones;
5. update this file;
6. leave a concrete Next Exact Task.
