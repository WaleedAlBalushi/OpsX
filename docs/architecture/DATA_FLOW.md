# OpsX Data Flow

**Status:** Working MVP data-flow contract

## 1. Expected-State Flow

```mermaid
flowchart LR
    A["Authoritative Baseline Source - TBD"]
    B["Baseline Import / Adapter / Controlled Entry"]
    C["Validation"]
    D[("PostgreSQL Baseline")]
    A --> B --> C --> D
```

The authoritative source is TBD. The MVP may use controlled manual/imported baseline data if direct integration is not available.

Expected state must include source/provenance so OpsX can explain where the baseline came from.

---

## 2. Live Observation Flow

```mermaid
flowchart LR
    S["Worker / Scheduler"]
    A["Integration Adapter"]
    E["External System"]
    M["Resource Mapping"]
    N["Normalization"]
    O[("Normalized Observations")]
    H[("Integration Health")]

    S --> A
    A --> E
    E --> A
    A --> H
    A --> M --> N --> O
```

### Required behavior

- collection is independent of frontend requests;
- adapter failure is recorded;
- provider identities are mapped to internal components;
- data is normalized before core assurance logic;
- observed time and received time are distinct where available.

---

## 3. Assurance Evaluation Flow

```mermaid
flowchart LR
    B[("Expected Baseline")]
    O[("Observations")]
    R["Rules / Configuration"]
    E["Assurance Engine"]
    A[("Assurance Results")]

    B --> E
    O --> E
    R --> E
    E --> A
```

The engine must produce deterministic, explainable results.

---

## 4. Read/API Flow

```mermaid
flowchart LR
    DB[("PostgreSQL")]
    API["Backend API"]
    UI["Web Frontend"]
    USER["SOC Engineer"]

    DB --> API --> UI --> USER
```

The frontend consumes OpsX domain concepts and should not need provider-specific schemas.

---

## 5. Full MVP Flow

```mermaid
flowchart TB
    BASE["Expected Customer State"]
    EXT["External Operational Systems"]
    WORKER["Worker / Scheduler"]
    ADAPTER["Integration Adapter"]
    MAP["External Resource Mapping"]
    NORM["Normalization"]
    DB[("PostgreSQL")]
    ENGINE["Assurance Engine"]
    API["Backend API"]
    UI["Web Frontend"]
    USER["SOC Engineer"]

    BASE --> DB

    WORKER --> ADAPTER
    ADAPTER --> EXT
    EXT --> ADAPTER
    ADAPTER --> MAP --> NORM --> DB

    DB --> ENGINE
    ENGINE --> DB

    DB --> API --> UI --> USER
```

---

## 6. Failure Flow

If collection fails:

```text
External system unreachable
        ↓
Adapter records failed collection
        ↓
IntegrationHealth updated
        ↓
Affected required observations become unavailable/stale
        ↓
Relevant assurance becomes Unknown or confidence becomes Partial/Stale
        ↓
Existing known Critical/Warning results elsewhere remain visible
```

Never generate false Healthy results from missing data.

---

## 7. Mock-First Flow

Mocks must enter the same path as real adapters:

```text
Synthetic provider response
        ↓
Mock adapter
        ↓
Resource mapping
        ↓
Normalization
        ↓
Persistence
        ↓
Assurance
```

Do not create a separate fake-data path that bypasses production architecture.

---

## 8. Scheduling and Retry

Exact scheduling/retry policies are not yet defined.

They depend on:

- API limits,
- source freshness expectations,
- provider capabilities,
- pilot scale,
- Beyon platform standards.

A message broker/Redis is not required until concurrency/reliability requirements justify it.

---

## 9. Provenance

Each normalized observation should preserve enough provenance to answer:

- which integration produced it,
- when the provider says it was observed,
- when OpsX received it,
- which external resource identity it came from,
- which internal component it maps to.

This is necessary for auditability and troubleshooting OpsX itself.
