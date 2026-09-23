# OpsX

> **SOC Engineering Operations & Assurance Platform**

OpsX is an internal SOC Engineering platform being designed for Beyon Cyber.

The goal of OpsX is to provide SOC Engineers with a centralized operational view of managed customer security environments and answer one core question:

> **Is everything Beyon is responsible for in this managed customer environment healthy and behaving as expected?**

OpsX is currently in the **PDR and technical-foundation phase**.

The project is being designed before implementation begins so that the MVP, architecture, integrations, data model, security model, documentation, and development workflow are clear before application code is written.

---

# 1. Project Overview

Beyon Cyber provides managed security services to customers.

A managed customer environment may contain different services and technologies depending on what the customer has subscribed to.

Examples may include:

- log ingestion
- firewalls
- servers
- databases
- syslog sources
- EDR
- endpoints
- collectors
- pipelines
- cloud environments
- cloud services
- infrastructure components
- other managed security components

SOC Engineering needs assurance that the parts of each managed customer environment that Beyon is responsible for are:

- available
- healthy
- reporting
- operating within expected limits
- correctly covered
- consistent with the customer's expected service

The problem is that this information may exist across multiple systems and monitoring platforms.

OpsX aims to provide one centralized operational assurance layer above those existing systems.

---

# 2. Business Problem

SOC Engineers may currently need to check different tools separately to understand whether a managed customer environment is healthy.

For example, an engineer may need to determine:

- how much data a customer is ingesting
- whether ingestion is above the customer's package allowance
- whether ingestion suddenly dropped
- which expected log sources are reporting
- when a source last sent data
- whether a server is available
- whether CPU usage is too high
- whether memory usage is unhealthy
- whether storage is close to capacity
- whether cloud resources are healthy
- whether expected managed components are still active
- whether the actual environment still matches what Beyon should be providing

This can make operational checks:

- repetitive
- distributed across different systems
- slower to understand
- harder to correlate
- easier to miss

OpsX is intended to reduce that fragmentation.

---

# 3. Core Project Idea

OpsX is based on **Expected vs Actual Assurance**.

It combines three major categories:

1. **Expected Customer Service / Package**
2. **Live Security / Telemetry State**
3. **Live Infrastructure Health**

These are evaluated together by the OpsX Assurance Engine.

```mermaid
flowchart TB

    A["Expected Customer Service / Package"]
    B["Live Security / Telemetry State"]
    C["Live Infrastructure Health"]

    A --> D["OpsX Assurance Engine"]
    B --> D
    C --> D

    D --> E["Healthy"]
    D --> F["Warning"]
    D --> G["Critical"]
    D --> H["Unknown"]

    E --> I["SOC Engineering Operational View"]
    F --> I
    G --> I
    H --> I
```

The goal is not only to display metrics.

OpsX should explain:

- what was expected
- what is actually happening
- whether there is a problem
- how serious the problem is
- why the status was assigned
- when the observation occurred
- whether the data is fresh
- which integration provided the information

---

# 4. Example: Ingestion Assurance

A customer may have an ingestion allowance of:

```text
Expected:
<= 20 GB/day
```

But OpsX may observe:

```text
Actual:
31.8 GB/day
```

The assurance result could be:

```text
Customer:
Example Customer

Check:
Log Ingestion

Expected:
<= 20 GB/day

Actual:
31.8 GB/day

Status:
Critical

Reason:
Configured package allowance exceeded.
```

This is different from simply displaying:

```text
31.8 GB/day
```

OpsX should explain what that number means in relation to the expected customer service.

---

# 5. Example: Source Assurance

A customer may be expected to have:

```text
Firewall-01
Firewall-02
DB-01
DB-02
Server-01
```

Each source may have a configured reporting freshness requirement.

Example:

| Source | Type | Expected Freshness | Last Seen | Assurance |
|---|---|---:|---:|---|
| FW-01 | Firewall | 5 min | 1 min ago | Healthy |
| DB-01 | Database | 30 min | 42 min ago | Warning |
| Server-01 | Server | 15 min | 2 hours ago | Critical |

OpsX should ideally know which individual source is unhealthy instead of only displaying:

```text
18 / 20 sources reporting
```

The total count can still be used as a summary.

---

# 6. Example: Infrastructure Assurance

Existing monitoring systems may already provide:

```text
CPU
Memory
Disk
Availability
Provider alarms
Cloud health
```

OpsX should not recreate AWS, CloudWatch, or another monitoring platform.

Instead, OpsX consumes the important health information.

Example:

```text
AWS reports:

CPU:
94%

Memory:
88%

Disk:
91%

Instance:
Running

Alarm:
High CPU
```

OpsX may normalize this into:

```text
Component:
SERVER-01

Infrastructure Status:
Warning / Critical

Reason:
High CPU and high disk usage.
```

Existing alarms and provider health information should be used where appropriate.

OpsX-specific configurable rules can be added only where required.

---

# 7. Primary User

The currently confirmed MVP user is:

> **SOC Engineer**

The intended workflow is:

```mermaid
flowchart TB

    A["SOC Engineer opens OpsX"]
    B["Select customer / environment"]
    C["View overall operational health"]
    D["Identify unhealthy or unknown component"]
    E["Understand expected vs actual state"]
    F["See severity, reason, freshness and history"]
    G["Use existing operational systems to investigate / resolve"]

    A --> B --> C --> D --> E --> F --> G
```

For the MVP, OpsX primarily helps the engineer:

> **detect and understand the operational issue**

The engineer can then continue investigation or remediation through the existing operational systems.

---

# 8. What OpsX Is

OpsX is:

> **An internal SOC Engineering operational assurance platform.**

It centralizes operational health information from existing systems and compares live state against expected customer state.

OpsX focuses on three major areas.

## 8.1 Service / Package Assurance

What has Beyon agreed or configured to provide?

Examples:

- ingestion allowance
- expected sources
- expected servers
- expected managed services
- expected cloud coverage
- other managed components

---

## 8.2 Security / Telemetry Assurance

Is the expected telemetry actually being received?

Examples:

- GB/day
- ingestion volume
- missing telemetry
- delayed telemetry
- source reporting
- source availability
- last-event time
- expected source coverage

---

## 8.3 Infrastructure Assurance

Is the infrastructure supporting the managed service healthy?

Examples:

- server availability
- CPU
- memory
- disk/storage
- hardware/resource health
- cloud resource health
- existing monitoring alarms

---

# 9. What OpsX Is NOT

OpsX is **not**:

- a SIEM
- an Orryx replacement
- a threat-investigation system
- a threat-hunting platform
- an EDR replacement
- an AWS monitoring replacement
- an infrastructure monitoring replacement
- an automated remediation platform in the MVP

Existing security and monitoring platforms continue doing their existing jobs.

OpsX sits above relevant operational systems and provides a centralized assurance view.

```mermaid
flowchart LR

    A["Operational / Monitoring Systems"]
    A --> B["OpsX"]

    B --> C["Operational Assurance"]

    D["SIEM / Orryx"]
    D --> E["Alerts / Threat Investigation / Security Analytics"]

    B -. "Does not replace" .-> D
```

---

# 10. MVP Objective

The MVP should prove:

> **OpsX can provide SOC Engineering with one reliable operational view of a selected managed customer environment, compare expected state against actual live state, automatically detect meaningful problems, and explain what requires attention.**

The first implementation does not need to support every technology or every managed customer.

The goal is to prove the assurance model using a small number of meaningful integrations.

---

# 11. MVP Scope

The current working MVP includes the following capabilities.

## Customer / Environment Overview

SOC Engineers should be able to see the overall operational status of selected managed environments.

Example:

```text
Customer A      Healthy
Customer B      Critical
Customer C      Warning
Customer D      Unknown
```

---

## Expected vs Actual Assurance

OpsX must compare:

```text
Expected State
      VS
Actual Observed State
```

Example:

```text
Expected Sources:
20

Reporting Sources:
18
```

---

## Ingestion Assurance

OpsX should support checks such as:

- actual GB/day
- package allowance
- approaching package limit
- exceeding package limit
- unexpectedly low ingestion
- near-zero ingestion
- missing ingestion

Two rule categories may eventually exist.

### Package / Capacity Rule

```text
Expected:
<= 20 GB/day

Actual:
31.8 GB/day
```

### Behavioral Rule

```text
Normal:
~8 GB/day

Current:
2 GB/day
```

Exact thresholds are not yet defined.

They should be configurable and/or confirmed with SOC Engineering.

---

## Source Assurance

OpsX should compare the expected source inventory against the currently reporting source inventory.

Where possible, each source should include:

- customer
- environment
- internal component ID
- external source ID
- source name
- source type
- expected freshness
- last event time
- reporting state

Freshness should not use one universal value for every source.

Different source types may require different reporting expectations.

---

## Infrastructure Assurance

OpsX should collect relevant infrastructure health information such as:

- availability
- CPU
- memory
- disk
- resource health
- provider alarms
- cloud health

Where an existing monitoring system already has trusted health states or alarms, OpsX should consume them rather than recreate the monitoring logic.

---

## Issue Visibility

OpsX should not only display:

```text
CRITICAL
```

It should provide enough context to understand the condition.

An assurance result should eventually provide information such as:

```text
Customer
Environment
Component
Check Type
Expected State
Actual State
Status
Reason
Observed Time
Data Freshness
Source Integration
```

---

## Integration Health

OpsX must understand whether its own external data integrations are working correctly.

Example:

```text
AWS Integration:
Unavailable

Last successful collection:
12 minutes ago
```

OpsX must never interpret unavailable data as a healthy customer component.

---

## Recent History

OpsX should keep enough historical information to understand changes over time.

Example:

```text
09:00  Healthy
09:30  Healthy
10:00  Warning
10:15  Critical
10:42  Critical
```

This allows an engineer to understand:

> **When did the problem begin?**

and:

> **What data caused this assurance result?**

---

## Read-Only Integrations

The MVP should use read-only access to operational systems.

OpsX should not:

- restart servers
- modify AWS resources
- change SIEM settings
- modify customer configurations
- perform remediation
- make production configuration changes

The MVP observes, evaluates, and explains.

---

## Mock-First Development

OpsX development should not depend on immediate access to real Beyon operational systems.

The platform should first be developed using:

- mock data
- synthetic data
- sanitized data
- mock integration adapters

Then approved real integrations can replace the mock adapters later.

---

# 12. Assurance Status Model

OpsX currently uses four main assurance states.

## Healthy

Everything required is available and within expected limits.

---

## Warning

Something is:

- approaching a limit
- degraded
- stale
- partially missing
- outside normal conditions
- requiring attention but not yet considered critical

---

## Critical

A significant condition exists.

Examples:

- required source unavailable
- major package limit exceeded
- required service missing
- important infrastructure unhealthy
- condition materially affecting the managed service

---

## Unknown

OpsX cannot confidently determine the component's health.

Examples:

- external API unavailable
- integration collection failed
- data is too old
- expected observation is missing
- required monitoring system cannot be reached

A fundamental OpsX rule is:

> **NO DATA != HEALTHY**

Another important rule is:

> **INTEGRATION DOWN != CUSTOMER COMPONENT DOWN**

---

# 13. Assurance Status and Data Confidence

Assurance state and data confidence are separate concepts.

For example:

```text
Ingestion:
Critical

AWS:
Unavailable
```

OpsX already knows that a Critical ingestion problem exists.

The system should therefore not hide that known problem behind an overall `Unknown`.

Instead:

```text
Overall Assurance:
Critical

Data Confidence:
Partial
```

Potential data-confidence states include:

```text
Complete
Partial
Stale
Unavailable
```

```mermaid
flowchart LR

    A["Known Critical Ingestion Issue"]
    B["AWS Data Unavailable"]

    A --> C["Overall Assurance: Critical"]
    B --> D["Data Confidence: Partial"]

    C --> E["SOC Engineer sees both"]
    D --> E
```

Initial customer-level aggregation can follow deterministic rules.

```text
Known Critical exists
        ↓
Customer = Critical

No Critical, but required data unavailable
        ↓
Customer = Unknown

No Critical + one or more Warning
        ↓
Customer = Warning

All required checks Healthy
        ↓
Customer = Healthy
```

---

# 14. High-Level System Architecture

The current working architecture is:

```mermaid
flowchart TB

    USER["SOC Engineer"]

    subgraph OPSX["OpsX Platform"]

        UI["Web Frontend"]

        API["Backend API"]

        WORKER["Worker / Scheduler"]

        ADAPTERS["Integration Adapters"]

        MAP["External Resource Mapping"]

        NORMALIZE["Normalization Layer"]

        DB[("PostgreSQL")]

        ENGINE["Deterministic Assurance Engine"]

    end

    subgraph SYSTEMS["External Operational Systems"]

        AWS["AWS / Infrastructure Monitoring"]

        ING["Ingestion System - TBD"]

        SRC["Source Monitoring System - TBD"]

        FUTURE["Future Approved Integrations"]

    end

    USER --> UI

    UI --> API

    API --> DB

    WORKER --> ADAPTERS

    ADAPTERS --> AWS
    ADAPTERS --> ING
    ADAPTERS --> SRC

    FUTURE -.-> ADAPTERS

    ADAPTERS --> MAP

    MAP --> NORMALIZE

    NORMALIZE --> DB

    DB --> ENGINE

    ENGINE --> DB

    DB --> API
```

---

# 15. Expected State Flow

OpsX requires a trustworthy customer baseline.

Conceptually:

```mermaid
flowchart LR

    A["Authoritative Beyon Baseline Source - TBD"]

    B["Customer / Environment Baseline"]

    C["Expected Ingestion"]

    D["Expected Sources"]

    E["Expected Infrastructure"]

    F["OpsX Database"]

    A --> B

    B --> C
    B --> D
    B --> E

    B --> F
```

The authoritative source of this information is currently unknown.

Possible sources may include:

- customer package information
- onboarding data
- CMDB
- internal portal
- database
- service-management platform
- controlled import
- another internal source

This must be confirmed with SOC Engineering.

For the MVP, a controlled manual entry or import may be acceptable if direct integration is not immediately available.

---

# 16. Background Collection

The Worker / Scheduler is responsible for collecting live operational data.

The worker must operate even when nobody has the dashboard open.

```mermaid
flowchart LR

    A["Scheduler"]

    B["Integration Adapter"]

    C["External System"]

    D["Raw Provider Data"]

    E["Normalization"]

    F["Store Observation"]

    G["Assurance Evaluation"]

    H["Store Assurance Result"]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
```

Collection intervals are not yet defined.

They will depend on:

- source type
- SOC Engineering requirements
- API limitations
- rate limits
- data freshness requirements
- monitoring system capabilities

---

# 17. Integration Adapter Architecture

External vendor APIs should not be directly mixed into OpsX business logic.

Instead:

```text
AWS
      \
       \
Ingestion ---> Integration Adapters ---> Normalized OpsX Observations
       /
      /
Sources
```

Every integration should translate vendor-specific data into the OpsX internal model.

Conceptually, adapters may eventually support operations such as:

```text
testConnection()

collectComponents()

collectObservations()

getIntegrationHealth()
```

The exact implementation interface will be designed later.

---

# 18. External Resource Mapping

Different platforms may identify the same managed component differently.

Example:

```text
AWS:

i-12345
```

may represent:

```text
OpsX:

SERVER-01
```

Another monitoring platform may represent the same server as:

```text
host-00982
```

OpsX therefore requires a concept similar to:

```text
External Resource Mapping
```

Conceptually:

```mermaid
flowchart LR

    A["AWS: i-12345"]
    B["Monitoring Tool: host-00982"]

    C["OpsX Managed Component: SERVER-01"]

    A --> C
    B --> C
```

This prevents vendor-specific IDs from becoming part of the core OpsX component model.

---

# 19. Normalization Layer

Different external systems provide different data structures.

OpsX converts them into a common internal observation format.

Example external information:

```text
AWS Instance:
i-12345

CPUUtilization:
94.2
```

Normalized OpsX observation:

```text
Customer:
Example Customer

Environment:
Production

Component:
SERVER-01

Metric:
cpu_utilization

Value:
94.2

Unit:
percent

Observed At:
10:42

Integration:
AWS
```

Potential observation information includes:

```text
customer_id
environment_id
component_id
component_type
metric
typed_value
unit
observed_at
received_at
integration_id
external_reference
provider_health_state
provider_alarm
```

The exact database implementation is not yet finalized.

---

# 20. Typed Observations

Observation values should maintain meaningful types.

Examples:

```text
CPU:
Number

last_event_at:
Timestamp

server_running:
Boolean

instance_state:
Status / Enum
```

OpsX should not turn every value into generic text or uncontrolled JSON.

The exact PostgreSQL representation will be decided during database design.

---

# 21. PostgreSQL

PostgreSQL is the current working choice for the main persistent datastore.

OpsX requires relational information such as:

```text
Customers
Environments
Service Baselines
Baseline Items
Managed Components
External Resource Mappings
Integrations
Observations
Assurance Rules
Assurance Results
Integration Health
Historical State
```

PostgreSQL provides a strong fit for these requirements.

Historical observations and assurance results should initially remain the source of truth.

The current dashboard state can initially be derived from the latest relevant database records using appropriate indexes.

A separate optimized current-state model should only be added later if performance requires it.

---

# 22. Assurance Engine

The initial Assurance Engine should be:

- deterministic
- explainable
- configurable
- testable

The MVP should not depend on an AI model deciding whether a component is healthy.

Example:

```text
Rule:

Daily ingestion must not exceed configured package allowance.
```

Input:

```text
Expected:
<= 20 GB/day

Actual:
31.8 GB/day
```

Output:

```text
Status:
Critical

Reason:
Daily ingestion exceeded configured package allowance.
```

Every result should be explainable from:

```text
Expected State
+
Observed State
+
Applied Rule
=
Assurance Result
```

---

# 23. Integration Health

OpsX must monitor whether its data integrations are functioning correctly.

Example:

```text
Integration:
AWS Monitoring

Status:
Unavailable

Last Successful Collection:
08:30

Current Time:
08:44
```

The related assurance result may become:

```text
Infrastructure:
Unknown

Reason:
Required AWS monitoring information is unavailable.
```

This must never automatically become:

```text
Infrastructure:
Healthy
```

---

# 24. Application Architecture

The backend is currently planned as a:

> **Modular Monolith**

This means OpsX has one backend codebase containing clearly separated modules.

Conceptually:

```text
backend/

├── api/
├── worker/
├── customers/
├── environments/
├── baselines/
├── components/
├── integrations/
├── normalization/
├── observations/
├── assurance/
├── integration-health/
└── persistence/
```

The API and worker can run as different processes.

However, they remain part of the same backend application and repository.

OpsX is **not currently planned as a microservices system**.

---

# 25. Runtime Architecture

The planned runtime model is:

```text
Frontend Process
        +
Backend API Process
        +
Worker / Scheduler Process
        +
PostgreSQL
```

The Backend API and Worker may use the same backend application code while starting through different entry points.

This gives OpsX operational separation without unnecessary distributed-system complexity.

---

# 26. Working Technology Direction

The technology stack is not fully locked yet.

## Frontend

Current candidate:

```text
React
Vite
TypeScript
```

Status:

> **Provisional**

Next.js remains an option.

Next.js may become more appropriate if Beyon's SSO/authentication design benefits from:

- server-side sessions
- secure BFF architecture
- server-side authentication handling
- other server-rendering requirements

---

## Backend

Current candidate:

```text
NestJS
TypeScript
```

Status:

> **Provisional**

Alternative:

```text
FastAPI
Python
```

The final decision should consider:

- Beyon engineering standards
- deployment environment
- available internal expertise
- integration requirements
- maintainability
- future analytics requirements

---

## Database

Current working choice:

```text
PostgreSQL
```

---

## Redis

Current requirement:

```text
None
```

Redis should only be introduced if a real requirement appears.

Potential future reasons could include:

- distributed worker queues
- caching
- distributed locks
- rate limiting
- temporary shared state

Redis should not be added only because it is commonly used.

---

# 27. Mock-First Development Strategy

OpsX should be developed without requiring immediate production access.

Initial flow:

```mermaid
flowchart LR

    A["Synthetic / Sanitized Data"]

    B["Mock Integration Adapters"]

    C["Normalization Layer"]

    D["PostgreSQL"]

    E["Assurance Engine"]

    F["Backend API"]

    G["Web Frontend"]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> D
    D --> F
    F --> G
```

Later:

```mermaid
flowchart LR

    A["Approved Beyon System"]

    B["Real Read-Only Adapter"]

    C["Same Normalization Layer"]

    D["Same OpsX Platform"]

    A --> B
    B --> C
    C --> D
```

The real adapter should replace the mock adapter without requiring the platform to be redesigned.

---

# 28. Security Principles

OpsX is currently intended to be an internal Beyon application.

Initial security principles include:

- production integrations should be read-only
- no automatic production remediation in the MVP
- no production configuration changes
- no API keys committed to Git
- no passwords committed to Git
- no production tokens committed to Git
- secrets should be provided through secure configuration
- customer/environment boundaries must be preserved
- external integration failures must be visible
- corporate Beyon SSO should be preferred where available

Authentication is still:

> **TBD — Confirm with Beyon**

---

# 29. Customer Separation

OpsX supports multiple managed customer environments.

However, the MVP is currently intended as an internal Beyon application.

It is **not currently designed as a customer-facing SaaS multi-tenant platform**.

Conceptually:

```text
Beyon SOC Engineers

        |
        +---- Customer A
        |
        +---- Customer B
        |
        +---- Customer C
```

Core domain records should therefore include appropriate identifiers such as:

```text
customer_id
environment_id
```

Separate databases or schemas per customer are not currently required unless Beyon security requirements later require stronger separation.

---

# 30. Out of Scope for Initial MVP

The following are deliberately outside the initial MVP:

- automatic remediation
- production configuration changes
- engineering workflow automation
- AI troubleshooting
- AI-generated assurance decisions
- ticket management
- ownership workflows
- acknowledgement workflows
- advanced machine-learning anomaly detection
- full EDR event ingestion
- every cloud provider
- every customer technology
- deep SIEM functionality
- threat investigation
- replacement of Orryx

These may become future capabilities.

They should not make the internship MVP unnecessarily large.

---

# 31. Future Direction

The longer-term vision is that OpsX becomes the first operational platform SOC Engineers open during their daily work.

Potential future areas include:

- more infrastructure integrations
- additional cloud platforms
- EDR coverage assurance
- collector health
- pipeline health
- database health
- richer behavioral baselines
- advanced anomaly detection
- guided troubleshooting
- engineering workflows
- recurring operational procedures
- safe automation where explicitly approved

Conceptually:

```mermaid
flowchart TB

    A["Problem Detected"]

    B["Identify Affected Component"]

    C["Launch Relevant Engineering Workflow"]

    D["Perform / Guide Checks"]

    E["Identify Probable Cause"]

    F["Recommend Next Action"]

    G["Track Resolution"]

    A --> B --> C --> D --> E --> F --> G
```

This is future scope.

The initial architecture should make future expansion possible without requiring the entire platform to be rebuilt.

---

# 32. Development Philosophy

OpsX will use a **documentation-first development process**.

The intended order is:

```mermaid
flowchart TB

    A["Understand Business Problem"]

    B["Define MVP"]

    C["Define PDR"]

    D["Define Architecture"]

    E["Define Data Model"]

    F["Define Integration Contracts"]

    G["Build Mock-First Foundation"]

    H["Build Assurance Engine"]

    I["Build Dashboard"]

    J["Connect Approved Real Integrations"]

    K["Validate With Pilot Environment"]

    L["Harden / Test / Document"]

    A --> B --> C --> D --> E --> F --> G --> H --> I --> J --> K --> L
```

Implementation should not begin by randomly creating application pages before the architecture and domain are understood.

---

# 33. Repository as the Project Source of Truth

OpsX will be developed using GitHub.

The Git repository should become the permanent project memory.

AI chat history should **not** be the authoritative source of project knowledge.

The principle is:

```text
AI Chat
=
Temporary Working Context

Git Repository
=
Permanent Project Context
```

Important project information should be committed to the repository.

---

# 34. AI-Assisted Development

AI will be heavily used during OpsX development.

The repository must therefore contain enough context for a completely new AI chat or coding agent to understand:

1. what OpsX is
2. the business problem
3. the MVP
4. the architecture
5. decisions already made
6. why those decisions were made
7. what has already been implemented
8. what is currently being worked on
9. what remains
10. what the next exact task is
11. which documentation must be read before changing a component

The project should not depend on previous ChatGPT conversation history.

---

# 35. AI Context Strategy

OpsX will use a retrieval-led context approach.

A new AI agent should conceptually follow:

```mermaid
flowchart TB

    A["New AI Chat / Agent"]

    B["Read AGENTS.md"]

    C["Read README.md"]

    D["Read CURRENT_STATE.md"]

    E["Read Relevant Architecture / Integration / Decision Docs"]

    F["Inspect Existing Source Code"]

    G["Understand Current Task"]

    H["Continue Development"]

    A --> B --> C --> D --> E --> F --> G --> H
```

Detailed knowledge should live in dedicated documentation rather than making `AGENTS.md` extremely large.

---

# 36. Planned Repository Structure

The exact code structure will be finalized once the technology decisions are complete.

The planned documentation structure is approximately:

```text
opsx/

├── README.md
├── AGENTS.md
├── .gitignore
├── .env.example
│
├── docs/
│
│   ├── project/
│   │   ├── CURRENT_STATE.md
│   │   ├── MVP_SCOPE.md
│   │   ├── OPEN_QUESTIONS.md
│   │   └── ROADMAP.md
│   │
│   ├── architecture/
│   │   ├── ARCHITECTURE.md
│   │   ├── DATA_MODEL.md
│   │   ├── DATA_FLOW.md
│   │   └── diagrams/
│   │
│   ├── integrations/
│   │
│   ├── security/
│   │
│   ├── api/
│   │
│   ├── ui/
│   │
│   ├── decisions/
│   │
│   ├── progress/
│   │
│   └── pdr/
│
├── frontend/
│
├── backend/
│
└── tests/
```

`frontend/`, `backend/`, and final code directories should be created after the technology foundation is finalized.

---

# 37. Planned Documentation

The following documents are planned.

## `AGENTS.md`

Instructions for AI coding agents.

It will contain:

- mandatory startup procedure
- architecture rules
- security rules
- documentation requirements
- verification requirements
- guidance on which documentation to read
- end-of-session requirements

---

## `docs/project/CURRENT_STATE.md`

The live development handoff document.

It should contain:

- current phase
- current objective
- completed work
- current work
- blockers
- recent important decisions
- relevant files
- test/verification state
- next exact task

This file should remain relatively small and frequently updated.

---

## `docs/project/MVP_SCOPE.md`

The authoritative definition of:

- MVP goal
- included capabilities
- excluded capabilities
- success criteria

---

## `docs/project/OPEN_QUESTIONS.md`

Beyon-specific and SOC Engineering dependencies that must not be guessed.

---

## `docs/project/ROADMAP.md`

Project development phases and major milestones.

---

## `docs/architecture/ARCHITECTURE.md`

Detailed technical architecture.

---

## `docs/architecture/DATA_MODEL.md`

Domain entities, relationships, and PostgreSQL design.

---

## `docs/architecture/DATA_FLOW.md`

How information travels from external systems through OpsX.

---

## `docs/integrations/`

Documentation for each real integration.

Each integration document should eventually describe:

- purpose
- source system
- authentication
- required permissions
- API endpoints
- collected fields
- collection frequency
- normalization mapping
- error handling
- health monitoring
- security considerations
- test strategy

---

## `docs/security/`

Authentication, authorization, secrets, data handling, and security requirements.

---

## `docs/api/`

Backend API contracts and conventions.

---

## `docs/ui/`

Frontend information architecture, design conventions, reusable components, and UX decisions.

---

## `docs/decisions/`

Architecture Decision Records.

These explain:

> **Why was this technical decision made?**

Examples may include:

```text
Why PostgreSQL?
Why modular monolith?
Why separate worker runtime?
Why no Redis initially?
Why normalization?
Why deterministic assurance?
```

---

## `docs/progress/`

Dated milestone/session records.

These explain:

> **What happened during development?**

Example:

```text
2026-09-23-project-foundation.md
2026-XX-XX-data-model.md
2026-XX-XX-mock-adapters.md
```

---

## `docs/pdr/PDR.md`

The final Project Design / Development Review document.

This will be written after the remaining major design questions are resolved.

---

# 38. Progress Continuity

At the end of meaningful development work, the repository should be updated so that another chat can continue.

Conceptually:

```mermaid
flowchart TB

    A["Development Session"]

    B["Implement / Design"]

    C["Run Verification"]

    D["Update Relevant Documentation"]

    E["Record Important Decision if Needed"]

    F["Update Progress Record"]

    G["Update CURRENT_STATE.md"]

    H["Commit to Git"]

    I["Next AI Chat Can Continue"]

    A --> B --> C --> D --> E --> F --> G --> H --> I
```

The most important requirement is that:

```text
CURRENT_STATE.md
```

always contains a clear:

> **Next Exact Task**

Bad example:

```text
Continue backend.
```

Good example:

```text
Implement the mock ingestion adapter using the IntegrationAdapter
contract and return normalized daily_ingestion observations for the
three sample environments.
```

---

# 39. Current Known Dependencies

Several Beyon-specific details remain intentionally unresolved.

These must be confirmed rather than assumed.

## Customer Baseline

TBD:

- authoritative expected-state source
- customer package source
- component inventory source
- availability of baseline API

---

## Ingestion

TBD:

- authoritative GB/day system
- historical ingestion availability
- read-only API access

---

## Source Health

TBD:

- authoritative source-monitoring system
- availability of last-event information
- source status information
- freshness thresholds

---

## Infrastructure

TBD:

- actual monitoring platforms used
- AWS/CloudWatch relevance
- available raw metrics
- available alarms
- trusted infrastructure thresholds

---

## Cribl

TBD:

- whether Cribl is relevant
- what operational information it exposes
- whether it should become an OpsX integration

---

## Pilot

TBD:

- real customer
- test customer
- lab environment
- sanitized data
- approved system access

---

## Authentication

TBD:

- Beyon SSO provider
- authentication protocol
- authorization requirements

---

## Deployment

TBD:

- development environment
- test environment
- hosting environment
- container platform
- VM / cloud / internal platform requirements

---

## Existing Engineering Workflow

TBD:

- which tools SOC Engineers currently check
- which checks are manual
- which checks are automated
- which checks consume the most engineering time

---

# 40. Current Working Decisions

The following are current working decisions.

```text
Product Name:
OpsX

Primary User:
SOC Engineer

Architecture:
Separate frontend
+
Modular monolith backend
+
Separate API and worker runtimes
+
PostgreSQL

Integration Strategy:
Read-only adapters

Data Strategy:
Normalized typed observations

Assurance Strategy:
Deterministic and explainable

Development Strategy:
Mock-first

Primary Database:
PostgreSQL

Redis:
Not currently required

Microservices:
Not currently required

Automatic Remediation:
Outside MVP
```

---

# 41. Current Technology Status

```text
Frontend
React + Vite + TypeScript
Status: Provisional

Backend
NestJS + TypeScript
Status: Provisional

Alternative Backend
FastAPI + Python

Database
PostgreSQL
Status: Working choice

Redis
Not currently required

Authentication
TBD with Beyon

Deployment
TBD with Beyon

Real Integrations
TBD with SOC Engineering
```

---

# 42. Current Project Phase

OpsX is currently in:

> **PDR / Technical Foundation**

Completed or substantially defined:

- business problem
- project objective
- primary user
- initial MVP boundary
- expected-vs-actual model
- ingestion assurance concept
- source assurance concept
- infrastructure assurance concept
- Healthy / Warning / Critical / Unknown model
- data confidence concept
- normalization architecture
- integration adapter architecture
- external resource mapping concept
- deterministic assurance approach
- integration-health requirement
- modular backend architecture
- separate worker/runtime approach
- PostgreSQL working decision
- mock-first strategy
- read-only integration strategy

Still to design:

- detailed domain model
- PostgreSQL schema
- detailed assurance-rule model
- API architecture
- frontend information architecture
- authentication implementation
- security model
- deployment architecture
- testing strategy
- observability
- real integration contracts
- final PDR

---

# 43. Planned Development Phases

```mermaid
flowchart TB

    P0["Phase 0
Repository & Documentation Foundation"]

    P1["Phase 1
Complete PDR & Technical Design"]

    P2["Phase 2
Mock-First Technical Foundation"]

    P3["Phase 3
Core Assurance Engine"]

    P4["Phase 4
SOC Engineering Dashboard"]

    P5["Phase 5
Approved Real Integrations"]

    P6["Phase 6
Validation & Hardening"]

    P7["Phase 7
Internship Delivery"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7
```

## Phase 0 — Repository & Documentation Foundation

- GitHub repository
- README
- AGENTS.md
- documentation structure
- current-state tracking
- decision records
- progress tracking

## Phase 1 — PDR & Technical Design

- domain model
- database architecture
- API architecture
- security
- authentication
- deployment
- testing strategy
- observability
- integration requirements
- risk analysis

## Phase 2 — Mock-First Technical Foundation

- frontend project
- backend project
- PostgreSQL
- worker runtime
- integration interface
- mock adapters
- normalized observations

## Phase 3 — Core Assurance Engine

- baselines
- ingestion assurance
- source assurance
- infrastructure assurance
- integration health
- customer health aggregation
- history

## Phase 4 — SOC Engineering Dashboard

- customer overview
- customer health view
- ingestion health
- source health
- infrastructure health
- issue explanations
- integration health
- history

## Phase 5 — Approved Real Integrations

- receive approved access
- implement real adapter
- validate data
- compare against mock implementation
- expand integrations where useful

## Phase 6 — Validation & Hardening

- unit tests
- integration tests
- end-to-end tests
- failure testing
- stale-data testing
- security validation
- performance validation
- documentation review

## Phase 7 — Internship Delivery

- final demonstration
- final PDR
- architecture documentation
- deployment documentation
- known limitations
- future roadmap
- project handover

---

# 44. Project Principle

The project should always preserve this idea:

```text
EXPECTED CUSTOMER SERVICE
            +
LIVE SECURITY / TELEMETRY
            +
LIVE INFRASTRUCTURE HEALTH
            ↓
      NORMALIZED STATE
            ↓
      ASSURANCE ENGINE
            ↓
HEALTHY / WARNING / CRITICAL / UNKNOWN
            ↓
SOC ENGINEERING OPERATIONAL VIEW
```

OpsX does not try to replace the systems underneath it.

Its purpose is to **understand, correlate, assure, and explain their operational state in relation to what Beyon is expected to provide.**

---

# 45. Repository Principle

The final project principle for development continuity is:

> **The repository is the source of truth. Chat history is not.**

A new engineer or AI agent should be able to understand the current project state from the repository and continue development without requiring the full history of previous AI conversations.

---

# OpsX

**One operational view. Expected vs actual. Explainable assurance.**
