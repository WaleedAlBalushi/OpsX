# OpsX

> **Self-Hosted Operational Assurance Platform for SOC / Security Engineering**

OpsX is an extensible, self-hosted platform for understanding whether managed services and the infrastructure that supports them are healthy, behaving as expected, and delivering the operational data they should.

The platform is designed so an organization can clone OpsX, run it inside its own environment, connect its own systems, define its own expectations and rules, and keep its operational data local.

Beyon Cyber is the first reference use case and the first source of real SOC Engineering requirements, but **OpsX core must remain organization-neutral and provider-neutral**.

The core question is:

> **Is the managed service healthy, where is the problem, what is affected, and why?**

OpsX is not intended to replace SIEM, cloud monitoring, infrastructure monitoring, EDR, ticketing, or other operational systems. It sits above them as an **operational assurance layer**.

---

# 1. Project Overview

Organizations operating managed security or operational services often depend on many systems at the same time:

- Windows and Linux hosts
- routers and switches
- firewalls and network devices
- cloud services such as AWS, Azure and Microsoft 365
- collectors and forwarding infrastructure
- VPN or other transport paths
- SIEM/indexer platforms such as Splunk or Microsoft Sentinel
- monitoring systems
- ticketing/case systems
- databases, APIs and internal tools

The health of the managed service therefore cannot always be understood from one product alone.

OpsX provides one place to answer:

```text
What should be happening?
        +
What is actually happening?
        +
Is the data trustworthy?
        +
What depends on the affected component?
        ↓
Operational Assurance
```

---

# 2. First Confirmed SOC Engineering Reference Flow

A SOC Engineering meeting on 2026-09-27 established the first real operational reference domain for OpsX.

A managed log-delivery path may look like:

```mermaid
flowchart LR
    SRC["Customer / Managed Sources\nLinux • Windows • Routers • Switches\nNetwork Devices • Cloud Apps"]
    COL["Collector"]
    VPN["Transport / VPN Tunnel"]
    SIEM["SIEM / Indexer\nSplunk • Sentinel • Other"]
    INT["Internal Indexing / Filtering / Processing"]

    SRC --> COL --> VPN --> SIEM --> INT
```

Important operational problems specifically identified include:

- license / ingestion issues
- SIEM errors
- host or source not reporting
- collector/pipeline problems where observable
- important operational errors mixed with known noise that can be ignored

This gives OpsX a clear first mission:

> **Understand the end-to-end log delivery chain and help the engineer see where a problem is occurring.**

---

# 3. Core Product Idea — Expected vs Actual

OpsX is built around **Expected vs Actual Assurance**.

```mermaid
flowchart TB
    EXP["Expected State\nService / Baseline / Required Sources / Limits"]
    OBS["Actual Observations\nTelemetry / Health / Last Seen / Errors"]
    INT["Integration Health\nFresh / Stale / Available / Unavailable"]

    EXP --> ENGINE["OpsX Assurance Engine"]
    OBS --> ENGINE
    INT --> ENGINE

    ENGINE --> H["Healthy"]
    ENGINE --> W["Warning"]
    ENGINE --> C["Critical"]
    ENGINE --> U["Unknown"]

    H --> VIEW["Operational View"]
    W --> VIEW
    C --> VIEW
    U --> VIEW
```

OpsX should not only show values.

It should explain:

- what was expected
- what was observed
- which rule was applied
- why the condition is Healthy / Warning / Critical / Unknown
- when the information was observed
- whether the information is fresh and trustworthy
- which integration supplied it
- which services or customers may be affected

---

# 4. Core Concepts

OpsX combines these main concepts:

1. **Expectation** — what should exist or happen.
2. **Observation** — what is actually happening.
3. **Assurance** — whether actual state satisfies expectation.
4. **Dependency** — what depends on what.
5. **Responsibility** — who owns or operates a component/service.
6. **Impact** — which services/customers/components may be affected.
7. **Integration Health** — whether OpsX can trust the external data it receives.
8. **Troubleshooting Context** — useful read-only guidance for investigation.

The important platform rules are:

```text
NO DATA != HEALTHY

INTEGRATION DOWN != CUSTOMER COMPONENT DOWN

KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

---

# 5. First Assurance Areas

The first implementation should focus on a small number of high-value checks rather than trying to support every possible technology immediately.

## 5.1 Host / Source Reporting

OpsX should help answer:

- Is the expected host/source reporting?
- When was the last event received?
- Is the source within its allowed freshness window?
- Is only one source affected or many?

Example:

| Source | Type | Expected Freshness | Last Seen | Assurance |
|---|---|---:|---:|---|
| FW-01 | Firewall | 5 min | 1 min ago | Healthy |
| DB-01 | Database | 30 min | 42 min ago | Warning |
| SERVER-04 | Windows | 15 min | 2 hours ago | Critical |

OpsX should prefer identifying the exact affected source rather than only displaying a summary such as `18 / 20 reporting`.

---

## 5.2 Ingestion / License / Capacity Assurance

Example:

```text
Expected:
<= 20 GB/day

Actual:
31.8 GB/day

Status:
Critical

Reason:
Configured ingestion allowance exceeded.
```

Possible future checks include:

- approaching ingestion limit
- ingestion over limit
- unexpected ingestion drop
- near-zero ingestion
- missing ingestion
- license/capacity condition from the SIEM platform

Thresholds must be configurable and should not be hard-coded to one company.

---

## 5.3 Collector / Pipeline Assurance

Where data is available, OpsX should understand whether the collector or forwarding layer is healthy.

Example:

```text
Source: SERVER-04
Collector: COLLECTOR-02
Collector Health: Healthy
Last Event: 47 minutes ago
```

This helps narrow the affected part of the path.

---

## 5.4 Transport / VPN Assurance

Where transport health is observable, OpsX should represent the state of the path between customer-side collection and the SIEM/indexer.

Example:

```text
Transport: Customer-A VPN
Status: Healthy
Last Check: 10:42
```

If transport data is unavailable, OpsX should show `Unknown` or reduced confidence rather than inventing a Healthy result.

---

## 5.5 SIEM / Indexer Assurance

The SIEM/indexer is a major point in the log pipeline.

OpsX should be able to consume relevant operational signals such as:

- indexing/ingestion health
- license/capacity conditions
- platform errors
- source visibility
- indexer or data-processing problems
- provider health signals where available

OpsX does **not** replace the SIEM.

It consumes the operational information needed for assurance.

---

## 5.6 Operational Error Assurance

SOC Engineering highlighted that some errors matter and some are known noise.

The first approach should remain deterministic:

```mermaid
flowchart LR
    RAW["Raw Operational Errors"]
    RULES["Known Error Rules"]
    IGNORE["Known Noise / No Action"]
    WARN["Warning"]
    CRIT["Critical"]

    RAW --> RULES
    RULES --> IGNORE
    RULES --> WARN
    RULES --> CRIT
```

The MVP should not use an LLM to decide whether an error is operationally important.

---

# 6. End-to-End Problem Isolation

The useful part of OpsX is not simply showing that a host is red.

It should help place the problem inside the dependency chain.

Example:

```text
SERVER-04
Last Event: 47 minutes ago
        ↓
COLLECTOR-02
Healthy
        ↓
VPN-A
Healthy
        ↓
SIEM / Indexer
Receiving other sources
```

OpsX can then explain:

```text
Affected Area:
Source / Host side

Status:
Critical

Reason:
Required source exceeded configured freshness threshold while downstream collection and SIEM signals remain available.
```

This is an explainable operational conclusion, not an AI root-cause claim.

---

# 7. Dependency and Impact Model

OpsX should understand known relationships between services and components.

```mermaid
flowchart TB
    COL["Shared Collector-02\nCritical"]
    SVC["Managed Log Collection"]
    A["Customer Alpha"]
    B["Customer Beta"]
    C["Customer Gamma"]

    COL --> SVC
    SVC --> A
    SVC --> B
    SVC --> C
```

If a shared component becomes unhealthy, OpsX may show:

```text
Component:
COLLECTOR-02

Status:
Critical

Affected Service:
Managed Log Collection

Affected Environments:
3
```

Impact must come from explicit known dependencies.

OpsX must not claim root cause when the relationship data does not support it.

---

# 8. Guided Troubleshooting

A future-strengthening feature is a guided troubleshooting view that reduces repeated scripts and command-heavy checks.

The first version should remain **read-only guidance**.

Example:

```mermaid
flowchart TB
    ISSUE["Host Not Reporting"]
    A["Check Last Event"]
    B["Check Collector"]
    C["Check Transport / VPN"]
    D["Check SIEM / Indexer"]
    E["Check Related Operational Errors"]
    F["Show Approved Runbook / Commands"]

    ISSUE --> A --> B --> C --> D --> E --> F
```

Initial OpsX should not automatically:

- restart servers
- change SIEM settings
- modify cloud infrastructure
- modify customer configuration
- execute remediation commands

---

# 9. Universal Integration Architecture

OpsX must not be rebuilt for every new company, product or provider.

The central integration rule is:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

```mermaid
flowchart LR
    EXT["External System"]
    CON["Connector / Adapter"]
    MAP["External Resource Mapping"]
    NORM["Normalization"]
    CAN["Canonical OpsX Data"]
    CORE["Assurance / Dependency / Impact"]

    EXT --> CON --> MAP --> NORM --> CAN --> CORE
```

Potential external systems may expose data through:

- REST/HTTP APIs
- cloud/provider SDKs
- approved read-only database access
- scheduled polling
- webhooks
- controlled CSV/file import
- future event/stream interfaces where justified

“Universal” does **not** mean zero work.

Every new provider may still need its own connector and mapping.

The difference is that the core platform should remain unchanged.

---

# 10. Connector Capability Model

Not every system provides the same type of information.

A connector should expose only the capabilities it supports.

Conceptual capabilities include:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Example:

```text
AWS Connector
✓ resource discovery
✓ observations
✓ health
✓ relationships

SIEM Connector
✓ source status
✓ ingestion
✓ platform errors
✓ health

Ticketing Connector
✓ workflow context
```

Mock and real connectors must use the same core contract.

---

# 11. External Resource Mapping

Different systems may refer to the same component using different IDs.

```mermaid
flowchart LR
    AWS["AWS\ni-12345"]
    MON["Monitoring Platform\nhost-00982"]
    CMDB["CMDB\nCI-4021"]
    OPSX["OpsX Managed Component\nCOLLECTOR-02"]

    AWS --> OPSX
    MON --> OPSX
    CMDB --> OPSX
```

Provider-specific IDs should not become one-off columns throughout the OpsX core database.

---

# 12. Normalization Layer

External systems can describe similar facts differently.

Example:

```text
Provider A:
state = running

Provider B:
status = UP

Provider C:
availability = true
```

After normalization, OpsX should work with a stable internal representation.

Example canonical observation:

```text
Component:
COLLECTOR-02

Metric:
availability

Value Type:
boolean

Value:
true

Observed At:
10:42

Received At:
10:43

Integration:
Infrastructure Monitoring
```

The assurance engine should not need to understand the original provider schema.

---

# 13. Typed Observations

Observation values must preserve semantic types.

Examples:

```text
cpu_utilization -> number
last_event_at   -> timestamp
server_running  -> boolean
instance_state  -> text/status
```

The initial PostgreSQL model is expected to support typed observation values such as:

```text
value_number
value_text
value_boolean
value_timestamp
value_json  # controlled structured values only
```

OpsX should not turn every observation into uncontrolled text or JSON.

---

# 14. Assurance Status Model

OpsX uses four main assurance states.

## Healthy

Required information is available and the condition is within expected limits.

## Warning

A condition is degraded, stale, approaching a limit, partially missing, or requires attention without meeting the Critical rule.

## Critical

A significant required condition is violated.

Examples:

- required source not reporting
- major ingestion/license problem
- important SIEM/indexer failure
- required collector or infrastructure unhealthy

## Unknown

OpsX cannot confidently determine the state.

Examples:

- integration unavailable
- required data missing
- data too old
- monitoring source cannot be reached

---

# 15. Assurance Status vs Data Confidence

Assurance status and confidence are separate.

Example:

```text
Ingestion:
Critical

Infrastructure Integration:
Unavailable
```

The overall result should not become Unknown and hide the known Critical issue.

Instead:

```text
Overall Assurance:
Critical

Data Confidence:
Partial
```

```mermaid
flowchart LR
    C["Known Critical Condition"] --> STATUS["Overall Assurance: Critical"]
    M["Other Required Data Missing"] --> CONF["Data Confidence: Partial"]
    STATUS --> UI["Engineer sees both"]
    CONF --> UI
```

Possible confidence states:

```text
Complete
Partial
Stale
Unavailable
```

---

# 16. High-Level OpsX Architecture

```mermaid
flowchart TB
    USER["SOC / Security Engineer"]

    subgraph OPSX["OpsX Platform"]
        UI["Web Frontend"]
        API["Backend API"]
        WORKER["Worker / Scheduler"]
        CONNECT["Universal Connector Layer"]
        MAP["External Resource Mapping"]
        NORM["Normalization Layer"]
        DB[("PostgreSQL")]
        ENGINE["Deterministic Assurance Engine"]
        IMPACT["Dependency / Impact Evaluation"]
    end

    subgraph SYSTEMS["External Systems"]
        BASE["Baseline / Service Source"]
        SRC["Source / Last-Seen System"]
        SIEM["SIEM / Indexer"]
        INFRA["Infrastructure / Cloud Monitoring"]
        TICKET["Ticket / Case System"]
        OTHER["Other Approved Systems"]
    end

    USER --> UI --> API --> DB

    WORKER --> CONNECT
    CONNECT --> BASE
    CONNECT --> SRC
    CONNECT --> SIEM
    CONNECT --> INFRA
    CONNECT --> TICKET
    CONNECT --> OTHER

    CONNECT --> MAP --> NORM --> DB

    DB --> ENGINE --> DB
    DB --> IMPACT --> DB
```

---

# 17. Background Collection Flow

The platform must continue collecting data even when nobody has the dashboard open.

```mermaid
flowchart LR
    SCH["Scheduler"]
    CON["Connector"]
    EXT["External System"]
    MAP["Resource Mapping"]
    NORM["Normalization"]
    OBS[("Observation")]
    ASSURE["Assurance Evaluation"]
    RESULT[("Assurance Result")]

    SCH --> CON --> EXT
    EXT --> CON
    CON --> MAP --> NORM --> OBS --> ASSURE --> RESULT
```

The worker should also record integration health for each collection attempt.

---

# 18. Integration Health

OpsX must distinguish external-system failure from customer/service failure.

Example:

```text
Integration:
Infrastructure Monitoring

Status:
Unavailable

Last Successful Collection:
12 minutes ago
```

A related assurance area may become:

```text
Infrastructure:
Unknown

Reason:
Required monitoring information is unavailable.
```

It must **not** become:

```text
Infrastructure:
Healthy
```

---

# 19. PostgreSQL Domain Direction

PostgreSQL is the working persistent datastore.

Core concepts include:

```text
Customer
Environment
ManagedService
ManagedComponent
ServiceBaseline
BaselineItem
ComponentDependency
ResponsibilityParty
Integration
IntegrationCapability
ExternalResourceMapping
Observation
AssuranceRule
AssuranceResult
IntegrationHealth
```

Historical observations and assurance results should remain the initial source of truth.

Current/latest state can be derived using indexed queries until performance proves a need for additional materialized state.

---

# 20. Application Architecture

The backend is planned as a **modular monolith**.

Conceptually:

```text
backend/
├── api/
├── worker/
├── customers/
├── environments/
├── services/
├── baselines/
├── components/
├── dependencies/
├── integrations/
│   ├── core/
│   └── connectors/
├── normalization/
├── observations/
├── assurance/
├── impact/
├── integration-health/
└── persistence/
```

The Backend API and Worker run as separate processes but come from the same backend codebase.

OpsX is **not currently planned as a microservices platform**.

---

# 21. Self-Hosted Deployment Model

The intended usage model is similar to other self-hosted security platforms:

```mermaid
flowchart TB
    GH["Git Repository"]
    CLONE["Clone OpsX"]
    CFG["Configure Environment / Connectors / Rules"]
    DOCKER["docker compose up"]
    LOCAL["Organization's Own OpsX Instance"]

    GH --> CLONE --> CFG --> DOCKER --> LOCAL
```

One deployment initially represents one organization.

Hosted multi-tenant SaaS behavior is **not required** for the first implementation.

The long-term local/self-hosted runtime target is:

```text
frontend
api
worker
postgres
```

API and worker should use the same backend image with different runtime commands.

---

# 22. Working Technology Direction

Current implementation direction:

```text
Frontend
React + Vite + TypeScript

Backend
NestJS + TypeScript

Database
PostgreSQL

Local / Self-Hosted Runtime
Docker Compose

Architecture
Modular Monolith

Integration Strategy
Provider-neutral connectors
```

Technology choices should change only when a real requirement justifies the change.

Redis, a message broker, Kubernetes, or additional databases are not required at this stage.

---

# 23. Mock-First Development

Real operational access should not block development.

```mermaid
flowchart LR
    MOCK["Synthetic / Sanitized Data"]
    CON["Mock Connector"]
    NORM["Normalization"]
    DB[("PostgreSQL")]
    ENG["Assurance Engine"]
    API["API"]
    UI["Frontend"]

    MOCK --> CON --> NORM --> DB --> ENG
    ENG --> DB --> API --> UI
```

Later:

```mermaid
flowchart LR
    REAL["Approved Real System"]
    CON["Real Read-Only Connector"]
    NORM["Same Normalization"]
    CORE["Same OpsX Core"]

    REAL --> CON --> NORM --> CORE
```

The real connector should replace the mock connector without redesigning the platform.

---

# 24. MVP Scope

The first implementation should prove the core assurance model through the log-pipeline reference domain.

In scope:

- customer/environment operational view
- host/source reporting freshness
- ingestion/license/capacity checks
- collector/pipeline health where observable
- transport/VPN health where observable
- SIEM/indexer health
- deterministic operational-error classification / known-noise suppression
- integration/data health
- explainable results
- recent history
- known dependency/impact relationships
- guided read-only troubleshooting context
- mock-first connectors
- read-only production integration design

The MVP succeeds if an engineer can understand:

```text
What is wrong?
Where is it wrong?
Why did OpsX mark it this way?
Is the data trustworthy?
What may be affected?
What should I check next?
```

---

# 25. Explicitly Out of Scope for Initial MVP

The initial MVP does not require:

- autonomous remediation
- restarting servers/resources
- changing SIEM configuration
- production write actions
- full ticket/case management
- full workflow automation engine
- AI-generated assurance decisions
- AI root-cause decisions
- advanced machine-learning anomaly detection
- support for every SIEM
- support for every cloud provider
- support for every customer technology
- SaaS multi-tenancy
- microservices
- Kubernetes

Future capability should not make the first usable version unnecessarily large.

---

# 26. Future Workflow / Notification Direction

A later capability may use:

```text
Trigger
   ↓
Condition
   ↓
Approved Action
```

Examples:

```text
Customer becomes Critical
        ↓
Condition remains true for configured time
        ↓
Send approved notification
```

or:

```text
Shared collector becomes Critical
        ↓
Multiple environments affected
        ↓
Notify responsible team
```

Possible future action connectors may include:

- email
- Microsoft Teams
- webhook
- external ticket creation

Write/remediation actions require a separate security and architecture decision.

---

# 27. Development Philosophy

OpsX follows a documentation-first, architecture-led process.

```mermaid
flowchart TB
    A["Understand Operational Problem"]
    B["Define MVP"]
    C["Define Domain / Data Model"]
    D["Define Connector Contracts"]
    E["Create PostgreSQL Foundation"]
    F["Build Backend + Worker"]
    G["Build Mock Connectors"]
    H["Build Assurance Engine"]
    I["Build Production Frontend"]
    J["Add Approved Real Connectors"]
    K["Validate / Harden"]
    L["Self-Hosted Docker Delivery"]

    A --> B --> C --> D --> E --> F --> G --> H --> I --> J --> K --> L
```

---

# 28. Planned Development Phases

```mermaid
flowchart TB
    P0["Phase 0\nRepository / Documentation Foundation"]
    P1["Phase 1\nDetailed Technical Design"]
    P2["Phase 2\nMock-First Technical Foundation"]
    P3["Phase 3\nCore Assurance Engine"]
    P4["Phase 4\nOperational Dashboard"]
    P5["Phase 5\nApproved Real Integrations"]
    P6["Phase 6\nValidation / Hardening"]
    P7["Phase 7\nDelivery / Handover"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7
```

The detailed roadmap is maintained in `docs/project/ROADMAP.md`.

---

# 29. Current Phase

OpsX is currently transitioning from **PDR / Technical Foundation** into real implementation planning.

Already established:

- product direction
- self-hosted organization-neutral model
- universal connector architecture
- log-pipeline first reference domain
- deterministic assurance model
- dependency/impact direction
- PostgreSQL working datastore
- Docker Compose delivery target
- clickable synthetic prototype

The next technical task is:

> **Finalize the physical PostgreSQL schema for the updated domain model, then initialize the real backend/database foundation and implement mock log-pipeline connectors.**

---

# 30. Repository Structure

Current/planned structure:

```text
OpsX/
├── README.md
├── AGENTS.md
├── .env.example                 # when real application config begins
├── docker-compose.yml           # planned runtime target
│
├── docs/
│   ├── project/
│   │   ├── CURRENT_STATE.md
│   │   ├── PRODUCT_VISION.md
│   │   ├── MVP_SCOPE.md
│   │   ├── ROADMAP.md
│   │   ├── OPEN_QUESTIONS.md
│   │   └── SOC_ENGINEERING_FINDINGS_2026-09-27.md
│   │
│   ├── architecture/
│   │   ├── ARCHITECTURE.md
│   │   ├── FOUNDATION_MODEL.md
│   │   ├── DATA_MODEL.md
│   │   ├── DATA_FLOW.md
│   │   └── diagrams/
│   │
│   ├── integrations/
│   ├── api/
│   ├── ui/
│   ├── security/
│   ├── deployment/
│   ├── testing/
│   ├── observability/
│   ├── decisions/
│   ├── progress/
│   └── pdr/
│
├── prototype/
├── frontend/                    # planned production frontend
├── backend/                     # planned production backend
└── tests/                       # planned shared/e2e tests
```

`prototype/` is a visual mock-data-only sample. It is not the production implementation.

---

# 31. Important Project Documents

Use these files as the current source of truth:

- `docs/project/CURRENT_STATE.md` — where the project is now and the next exact task
- `docs/project/PRODUCT_VISION.md` — durable product vision
- `docs/project/MVP_SCOPE.md` — current MVP boundaries
- `docs/project/ROADMAP.md` — development phases
- `docs/project/OPEN_QUESTIONS.md` — unresolved facts that must not be invented
- `docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md` — confirmed meeting findings
- `docs/architecture/ARCHITECTURE.md` — application architecture
- `docs/architecture/FOUNDATION_MODEL.md` — domain and connector foundation
- `docs/architecture/DATA_MODEL.md` — domain/database design
- `docs/architecture/DATA_FLOW.md` — collection and processing flow
- `docs/integrations/README.md` — universal connector strategy
- `docs/decisions/` — architecture decision records

---

# 32. Repository as Source of Truth

AI chats and design discussions are temporary working context.

The repository is the permanent project memory.

```mermaid
flowchart LR
    CHAT["Chat / Meeting / Working Session"]
    DOCS["Repository Documentation"]
    CODE["Implementation"]
    NEXT["Next Engineer / AI Agent"]

    CHAT --> DOCS
    DOCS --> CODE
    DOCS --> NEXT
    CODE --> NEXT
```

A new engineer or AI agent should be able to understand the project by reading the repository instead of needing previous chat history.

---

# 33. Project Principle

The project should preserve this picture:

```mermaid
flowchart TB
    EXPECTED["EXPECTED SERVICE / BASELINE"]
    LIVE["LIVE OPERATIONAL DATA"]
    PIPE["PIPELINE / INFRASTRUCTURE HEALTH"]
    DATA["INTEGRATION / DATA HEALTH"]

    EXPECTED --> NORM["NORMALIZED OPSX STATE"]
    LIVE --> NORM
    PIPE --> NORM
    DATA --> NORM

    NORM --> ASSURE["DETERMINISTIC ASSURANCE ENGINE"]
    ASSURE --> RESULT["HEALTHY / WARNING / CRITICAL / UNKNOWN"]
    RESULT --> IMPACT["EXPLANATION + IMPACT + TROUBLESHOOTING CONTEXT"]
    IMPACT --> USER["SOC / SECURITY ENGINEER"]
```

OpsX does not try to replace the systems underneath it.

Its purpose is to **connect, normalize, assure, correlate and explain operational state in one place**.

---

# OpsX

**One operational view. Expected vs actual. Explainable assurance. Self-hosted. Extensible.**
