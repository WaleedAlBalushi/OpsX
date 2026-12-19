# OpsX Product Vision

**Status:** Working product vision  
**Last Updated:** 2026-09-27

## Purpose

OpsX is a **self-hosted, organization-neutral operational-assurance platform** for SOC / Security Engineering teams.

Its purpose is to answer:

> **Is the managed service healthy, where is the problem, what is affected, and why?**

Beyon Cyber is the first reference use case, but OpsX core must not depend on Beyon-specific systems, names, thresholds or deployment assumptions.

## First Reference Domain — Managed Log Pipeline

SOC Engineering confirmed a practical service-delivery chain:

```text
Sources / Hosts / Network Devices / Cloud Apps
        ↓
     Collector
        ↓
 Transport / VPN
        ↓
  SIEM / Indexer
        ↓
Internal Processing / Filtering
```

The first implementation should make this chain observable and explainable.

Key issues to assure include:

- license / ingestion problems;
- SIEM/indexer errors;
- host/source not reporting;
- collector/pipeline issues where observable;
- transport/VPN issues where observable;
- important operational errors mixed with ignorable noise.

## Core Product Concepts

1. **Expectation** — what should exist or happen.
2. **Observation** — what is actually happening.
3. **Assurance** — Healthy / Warning / Critical / Unknown.
4. **Dependency** — what depends on what.
5. **Responsibility** — who operates/owns a component or service.
6. **Impact** — which services/customers/components may be affected.
7. **Integration Health** — whether OpsX can trust the data it receives.

```text
Expected State
    +
Operational Observations
    +
Service-Delivery Infrastructure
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

## Universal Integration Principle

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

```text
External System
    -> Connector
    -> Resource Mapping
    -> Normalization
    -> Canonical OpsX Data
    -> Assurance / Dependency / Impact
```

Connectors may use REST, SDKs, approved read-only database access, polling, webhooks, controlled imports or future event/stream mechanisms where justified.

## Self-Hosted Product Model

The intended deployment model is:

```text
GitHub repository
    -> clone
    -> configure integrations / rules
    -> docker compose up
    -> organization runs its own local OpsX instance
```

One installation represents one organization initially. Full hosted multi-tenant SaaS is out of scope.

## Guided Troubleshooting Direction

OpsX should help engineers move from detection to investigation without forcing them to remember every script/command.

Example:

```text
Host not reporting
  -> check last event
  -> check collector
  -> check transport/VPN
  -> check SIEM/indexer
  -> check related operational errors
  -> show approved runbook/command references
```

Initial troubleshooting remains read-only. OpsX does not execute remediation in the MVP.

## Error Assurance Direction

Operational error streams may contain both actionable errors and known noise.

The first approach should be deterministic/configurable:

```text
Operational Errors
      ↓
Normalize
      ↓
Rule Classification
      ↓
Ignore Known Noise / Warning / Critical
      ↓
Show Useful Findings
```

No AI-based health decision is required for the first implementation.

## Product Boundaries

OpsX is not a SIEM, EDR, cloud-monitoring replacement, ticketing replacement or autonomous remediation platform.

Its value is the assurance layer above existing tools.

Core rules remain:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

## Delivery Direction

Working runtime target:

```text
frontend
api
worker
postgres
```

Docker Compose is the local/demo/self-hosted target.

## Product Principle

> **Connect broadly, normalize consistently, evaluate deterministically, and explain operational problems in service context.**
