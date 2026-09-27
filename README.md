# OpsX

> **Self-Hosted Operational Assurance Platform for SOC / Security Engineering**

OpsX is an extensible, self-hosted platform for understanding whether managed services and their supporting infrastructure are healthy, behaving as expected, and delivering the required operational data.

It is designed so any organization can clone the repository, connect its own systems, define its own rules and thresholds, and run OpsX locally in its own environment.

Beyon Cyber is the first reference use case, but OpsX core must remain organization-neutral.

## Core Question

> **Is the managed service healthy, where is the problem, what is affected, and why?**

OpsX does not replace SIEM, cloud monitoring, infrastructure monitoring, ticketing, EDR or other operational systems. It sits above them as an assurance layer.

---

## Current First Reference Use Case

SOC Engineering confirmed an end-to-end managed log-delivery flow similar to:

```text
Customer / Managed Sources
Linux / Windows / Routers / Switches / Network Devices / Cloud Apps
        ↓
     Collector
        ↓
 Transport / VPN
        ↓
  SIEM / Indexer
Splunk / Sentinel / other platforms
        ↓
Internal Processing / Filtering
```

The first implementation will use this as the main reference domain while keeping the core generic.

Important operational problems identified include:

- license / ingestion issues;
- SIEM errors;
- host or source not reporting;
- collector/pipeline problems where observable;
- important operational errors mixed with ignorable noise.

OpsX should help an engineer understand **where in the chain the problem is happening** rather than only showing a red status.

---

## Core Product Model

OpsX combines:

1. **Expectation** — what should exist or happen.
2. **Observation** — what is actually happening.
3. **Assurance** — Healthy / Warning / Critical / Unknown.
4. **Dependency** — what depends on what.
5. **Responsibility** — who owns or operates the component/service.
6. **Impact** — which services/customers/components may be affected.
7. **Integration Health** — whether OpsX can trust the data it receives.

```text
Expected State
      +
Operational Data
      +
Infrastructure / Pipeline Health
      +
Integration Health
        ↓
       OpsX
        ↓
Normalize + Map + Evaluate
        ↓
Healthy / Warning / Critical / Unknown
        ↓
Explain Why + Show Impact + Troubleshooting Context
```

Core rules:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

---

## Universal Integration Architecture

OpsX must not be rebuilt for every new product or company.

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

```text
External System
    ↓
Connector / Adapter
    ↓
External Resource Mapping
    ↓
Normalization
    ↓
Canonical OpsX Data
    ↓
Assurance / Dependency / Impact
```

Connectors may use the interface appropriate to each system, including REST APIs, SDKs, approved read-only database access, polling, webhooks or controlled imports.

Mock and real connectors must use the same internal contract.

---

## First Assurance Areas

The initial implementation should prove:

- source/host reporting and last-seen freshness;
- ingestion / license / capacity assurance;
- SIEM/indexer operational health;
- collector health where observable;
- transport/VPN health where observable;
- important operational-error visibility;
- deterministic filtering of known noise;
- integration/data health;
- recent status/history;
- dependency/impact where explicit relationships are known.

Example:

```text
Host Not Reporting

Source: SERVER-04
Last Event: 47 minutes ago
Collector: Healthy
Transport: Healthy
SIEM: Receiving other sources
Status: Critical
Reason: Required source exceeded freshness threshold
```

---

## Guided Troubleshooting

OpsX should reduce repeated scripts and command-heavy investigation by presenting structured, read-only troubleshooting guidance.

Example:

```text
Host not reporting
  -> check last event
  -> check collector status
  -> check transport/VPN
  -> check SIEM/indexer state
  -> check related operational errors
  -> show approved runbook/command references
```

The initial MVP does **not** execute remediation or change production systems.

---

## Self-Hosted Delivery

The intended usage model is:

```text
GitHub
  ↓
Clone OpsX
  ↓
Configure integrations / rules / local environment
  ↓
docker compose up
  ↓
Organization runs its own OpsX instance
```

Initial runtime shape:

```text
frontend
api
worker
postgres
```

API and worker come from the same backend codebase but run as separate processes.

One deployment represents one organization in the initial design. Multi-tenant SaaS behavior is not required.

---

## Working Technology Direction

Current implementation direction:

- Frontend: React + Vite + TypeScript
- Backend: NestJS + TypeScript
- Database: PostgreSQL
- Local/self-hosted orchestration: Docker Compose
- Architecture: modular monolith
- Integrations: provider-neutral connector layer

These choices can be revisited deliberately if a real requirement justifies it.

---

## Repository Structure

```text
OpsX/
├── README.md
├── AGENTS.md
├── docs/
├── prototype/
└── future production application code
```

`prototype/` is a synthetic, clickable visual sample only. It is not the final production frontend.

Important docs:

- `docs/project/CURRENT_STATE.md`
- `docs/project/PRODUCT_VISION.md`
- `docs/project/MVP_SCOPE.md`
- `docs/project/ROADMAP.md`
- `docs/project/OPEN_QUESTIONS.md`
- `docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/architecture/FOUNDATION_MODEL.md`
- `docs/integrations/README.md`
- `docs/decisions/`

---

## Current Phase

OpsX is moving from product/design validation into the **real technical foundation**.

The next implementation work is to finalize the physical PostgreSQL schema and then initialize the real backend/database/connector foundation using mock data first.

Real organization-specific systems, credentials, thresholds and production access remain configurable and are not hard-coded into the platform.
