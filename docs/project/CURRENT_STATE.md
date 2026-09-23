# OpsX Current State

**Last Updated:** 2026-09-23

---

## Current Phase

PDR and Technical Foundation

OpsX is currently in the planning and architecture phase.

Application implementation has not started yet.

The current goal is to complete the project foundation, architecture, data model, integration strategy, security model, deployment approach, testing strategy, and PDR before beginning serious development.

---

## Current Objective

Build a repository structure that acts as the permanent source of truth for OpsX.

The repository must contain enough information for a new engineer or AI coding agent to understand:

- what OpsX is
- what has already been decided
- what remains unknown
- the current architecture
- the current development phase
- the exact next task

AI conversation history must not be required to continue development.

---

## Project Identity

**Project Name:** OpsX

**Description:** SOC Engineering Operations & Assurance Platform

**Primary User:** SOC Engineer

**Purpose:**

OpsX provides a centralized operational assurance view of managed customer security environments.

It compares:

- expected customer service/package
- live security/telemetry state
- live infrastructure health

and produces explainable assurance results.

---

## Core Project Question

> Is everything Beyon is responsible for in this managed customer environment healthy and behaving as expected?

---

## Completed Product Decisions

The following product concepts have been defined.

### Core Assurance Model

OpsX compares:

```text
Expected State
     VS
Actual State
```

Expected state may include:

- ingestion allowance
- expected sources
- expected servers
- expected managed services
- expected infrastructure
- other required components

Actual state may include:

- GB/day
- source reporting
- last-event time
- server availability
- CPU
- memory
- disk
- cloud health
- monitoring alarms

---

## MVP Assurance Areas

The current MVP focuses on:

1. Customer/environment overview
2. Expected vs actual comparison
3. Ingestion assurance
4. Source assurance
5. Infrastructure assurance
6. Issue explanation
7. Integration/data health
8. Recent history
9. Read-only integrations
10. Mock-first development

---

## Assurance States

OpsX currently uses:

```text
Healthy
Warning
Critical
Unknown
```

### Important Rule

```text
NO DATA != HEALTHY
```

Integration failure must not automatically be interpreted as customer component failure.

---

## Data Confidence

Assurance status and data confidence are separate concepts.

Potential confidence states:

```text
Complete
Partial
Stale
Unavailable
```

Example:

```text
Known ingestion issue:
Critical

AWS monitoring unavailable:
Partial data confidence

Overall:
Critical
```

A known Critical problem must not be hidden behind Unknown simply because another data source is unavailable.

---

## Current Architecture Decision

The working architecture is:

```text
Separate Web Frontend
        +
Modular Monolith Backend
        +
Backend API Runtime
        +
Separate Worker / Scheduler Runtime
        +
PostgreSQL
```

The API and worker will use the same backend codebase but may run as separate processes.

Microservices are not currently required.

---

## Data Flow

The current planned data flow is:

```text
External Operational Systems
        ↓
Read-Only Integration Adapters
        ↓
External Resource Mapping
        ↓
Normalization Layer
        ↓
PostgreSQL
        ↓
Deterministic Assurance Engine
        ↓
Assurance Results
        ↓
Backend API
        ↓
Web Frontend
        ↓
SOC Engineer
```

---

## Integration Strategy

External vendors must be isolated through integration adapters.

The core OpsX assurance engine should not understand vendor-specific API formats.

Examples of external systems may include:

```text
AWS
Ingestion system
Source monitoring system
Future EDR
Collectors
Other monitoring systems
```

The exact Beyon systems are still unknown.

---

## Normalization Strategy

Vendor data is converted into a common OpsX observation format.

Conceptually:

```text
Customer
Environment
Component
Metric
Typed Value
Unit
Observed Time
Received Time
Integration
Provider Health
```

The exact database representation is not finalized yet.

---

## External Resource Mapping

OpsX must map vendor-specific resource identities to internal managed components.

Example:

```text
AWS:
i-12345

        ↓

OpsX Managed Component:
SERVER-01
```

A single managed component may have identities in more than one external system.

---

## Assurance Engine

The MVP Assurance Engine must be:

- deterministic
- explainable
- configurable
- testable

AI should not determine the health state in the MVP.

Example:

```text
Expected:
<= 20 GB/day

Actual:
31.8 GB/day

Status:
Critical

Reason:
Package allowance exceeded.
```

---

## Database Decision

Current working database:

```text
PostgreSQL
```

PostgreSQL will likely store:

- customers
- environments
- baselines
- baseline items
- managed components
- resource mappings
- integrations
- observations
- assurance rules
- assurance results
- integration health
- historical state

Detailed database design has not started yet.

---

## Redis

Redis is currently:

```text
NOT REQUIRED
```

Redis should only be introduced if a real requirement appears.

Possible future reasons:

- distributed task queue
- caching
- distributed locks
- temporary shared state
- rate limiting

---

## Mock-First Development

OpsX will initially be developed using:

- synthetic data
- sanitized data
- mock adapters

Real Beyon integrations will be added later after approved access is available.

Mock and real adapters should use the same internal contracts.

---

## Security Direction

Current working principles:

- OpsX is an internal Beyon application
- production integrations are read-only for the MVP
- no automatic remediation
- no production configuration changes
- no secrets committed to Git
- customer/environment boundaries must be preserved
- Beyon corporate SSO is preferred

Exact authentication requirements are still unknown.

---

## Working Technology Direction

### Frontend

```text
React + Vite + TypeScript
```

Status:

**Provisional**

Next.js remains an option depending on Beyon authentication/SSO requirements.

### Backend

```text
NestJS + TypeScript
```

Status:

**Provisional**

FastAPI + Python remains an alternative depending on Beyon standards and technical requirements.

### Database

```text
PostgreSQL
```

Status:

**Working decision**

---

## Out of Scope for Initial MVP

The following are currently outside the first MVP:

- automatic remediation
- engineering workflow automation
- AI troubleshooting
- AI health decisions
- ticket management
- acknowledgement workflows
- ownership workflows
- advanced ML anomaly detection
- full EDR event ingestion
- support for every cloud provider
- support for every customer technology
- deep SIEM functionality
- threat investigation
- replacement of Orryx

---

## Repository Foundation Completed

The following repository-level files currently exist or are being established:

```text
README.md
AGENTS.md
docs/project/CURRENT_STATE.md
```

---

## Beyon / SOC Engineering Dependencies

The following information must still be confirmed.

### Customer Baseline

- authoritative baseline source
- customer package source
- component inventory source
- API availability

### Ingestion

- authoritative GB/day source
- available history
- read-only API availability

### Source Health

- authoritative reporting-source system
- last-event availability
- source status availability
- freshness thresholds

### Infrastructure

- actual monitoring platforms
- AWS/CloudWatch usage
- available metrics
- existing alarms
- accepted thresholds

### Integrations

- whether Cribl is relevant
- available read-only APIs

### Pilot Environment

- real customer
- test customer
- lab environment
- sanitized data
- approved access

### Authentication

- Beyon SSO provider
- authentication protocol
- authorization requirements

### Deployment

- hosting environment
- development environment
- test environment
- available infrastructure

---

## Current Repository Work

The repository documentation/context foundation is being created.

Completed:

```text
README.md
AGENTS.md
CURRENT_STATE.md
```

Next documentation files will be created gradually rather than all at once.

---

## Next Exact Task

Create:

```text
docs/project/OPEN_QUESTIONS.md
```

The purpose of this file will be to maintain all unresolved questions that require confirmation from SOC Engineering or Beyon.

After that:

```text
docs/project/MVP_SCOPE.md
```

Then:

```text
docs/project/ROADMAP.md
```

Then architecture documentation can begin.

---

## Rule for Future Sessions

At the end of every meaningful development session:

1. update relevant documentation
2. record major decisions
3. update this file
4. update the Next Exact Task
5. run required verification
6. commit the work to Git

A completely new AI agent should be able to read this file and understand exactly where OpsX development stopped.
