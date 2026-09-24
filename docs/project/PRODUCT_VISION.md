# OpsX Product Vision

**Status:** Working product vision  
**Last Updated:** 2026-09-24

## Purpose

OpsX is an internal SOC Engineering operational-assurance platform for Beyon Cyber.

Its purpose is to answer, in one place:

> Is the managed service healthy, is Beyon's service-delivery infrastructure healthy, what is affected, and why?

OpsX sits above existing operational systems. It does not replace SIEM, cloud monitoring, infrastructure monitoring, ticketing, or other source platforms.

## Core Model

OpsX combines six concepts:

1. **Expectation** — what should exist or happen.
2. **Observation** — what is actually happening.
3. **Assurance** — whether actual state satisfies the expectation.
4. **Dependency** — what depends on what.
5. **Responsibility** — who is responsible for the component/service.
6. **Impact** — which customers/services/components may be affected.

Conceptually:

```text
Expected Service / Baseline
        +
Customer Operational Data
        +
Beyon Service-Delivery Infrastructure
        +
Integration / Data Health
        ↓
       OpsX
        ↓
Normalize + Map + Evaluate
        ↓
Healthy / Warning / Critical / Unknown
        ↓
Explain Why + Show Impact + Link Workflow Context
```

## Universal Integration Principle

OpsX should be able to connect to different technologies without redesigning its core for every provider.

The working principle is:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

Conceptually:

```text
External System
    -> Connector / Adapter
    -> Resource Mapping
    -> Normalization
    -> Canonical OpsX Data
    -> Assurance / Dependency / Impact
```

The exact external systems are still TBD. Connectors may use the interface appropriate to each approved system, such as API, cloud SDK, read-only database access, scheduled polling, webhook or controlled import.

“Universal” means a stable extension model, not zero integration work. Each provider still requires an approved connector and mapping.

## Three Health Domains

### 1. Customer Assurance

Examples:

- service/package expectations,
- ingestion assurance,
- source reporting/freshness,
- customer-specific infrastructure or managed components.

### 2. Beyon Service-Delivery Infrastructure Assurance

OpsX should also understand infrastructure Beyon uses to deliver the managed service, not only customer-owned infrastructure.

Examples may include:

- AWS resources,
- collectors,
- pipelines,
- shared servers,
- gateways,
- cloud resources,
- other service-delivery components.

A shared Beyon component may support multiple managed customers.

### 3. OpsX Integration / Data Health

OpsX separately evaluates whether its own data sources are trustworthy and fresh.

Core rules remain:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

## Dependency and Impact Vision

A major product direction is to understand service dependencies and blast radius.

Example:

```text
Beyon Collector-02
        ↓
Managed Log Collection
        ↓
Customer Alpha
Customer Gamma
Customer Delta
Customer Orion
```

If the collector becomes unhealthy, OpsX should be able to show that the component is Beyon-owned/shared and identify potentially affected services/customers without pretending that every symptom is an independent failure.

The MVP should remain deterministic and explainable. Dependency-based impact does not imply AI root-cause determination.

## Responsibility / Ownership

The model should preserve who is responsible for a service/component. Working categories to validate with Beyon include:

- Beyon,
- Customer,
- Third Party,
- Shared.

Operational-team ownership may also be useful, but exact terminology and sources must be confirmed with SOC Engineering/Beyon.

## Baseline Drift

A future useful capability is identifying differences between the approved expected baseline and the currently observed inventory/configuration.

Examples:

- expected component missing,
- new unrecognized component observed,
- expected dependency changed,
- expected service coverage no longer matches reality.

Baseline drift should produce explainable assurance findings rather than an opaque score.

## Workflow / Notification Vision

OpsX may later include an approved workflow/notification capability.

Working pattern:

```text
Trigger
  ↓
Condition
  ↓
Action
```

Examples:

- customer becomes Critical -> send email/notification,
- shared Beyon component remains Critical for configured time -> notify responsible team,
- integration becomes unavailable/stale -> notify platform team,
- scheduled assurance summary -> send report.

For the current MVP, external production integrations remain read-only and OpsX does not perform autonomous remediation.

Notification/workflow actions must be explicitly approved before production implementation. Actions such as restarting servers, changing cloud resources, changing SIEM configuration, or other remediation are not part of the current MVP.

## Delivery Vision

The working local/demo/handover target is Docker Compose with the main runtime units:

```text
Frontend
Backend API
Worker / Scheduler
PostgreSQL
```

API and worker come from the same backend application/codebase but run as separate processes. Actual Beyon production hosting remains TBD.

## UI Vision

The operational experience may include:

- Operations Overview,
- Customer / Environment Assurance,
- Service-Delivery Infrastructure,
- Integration Health,
- Linked Tickets / External Workflow Context,
- Impact / Dependency View,
- Recent Assurance / Change History,
- future Workflows / Notifications.

The current `prototype/` directory is a visual, mock-data-only demonstration used for proposal screenshots, concept explanation, and SOC Engineering feedback. It is not the production implementation.

## Product Principle

OpsX should not try to become every underlying platform.

The value is the assurance layer:

> Know what Beyon should be delivering, observe what is actually happening across customer and Beyon-owned infrastructure, understand dependencies and data confidence, and show SOC Engineering what requires attention and why.
