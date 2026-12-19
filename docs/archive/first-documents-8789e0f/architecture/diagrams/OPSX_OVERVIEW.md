# OpsX Architecture Overview Diagram

This file contains the current compact architecture diagram used for project explanation and PDR work.

```mermaid
flowchart TB

    USER["SOC Engineer"]

    subgraph EXPECTED["Expected State"]
        BASELINE["Customer / Environment Baseline"]
    end

    subgraph LIVE["Live Operational Systems"]
        ING["Ingestion System - TBD"]
        SRC["Source Monitoring - TBD"]
        INFRA["AWS / Infrastructure Monitoring - TBD"]
    end

    subgraph OPSX["OpsX"]
        UI["Web Frontend"]
        API["Backend API"]
        WORKER["Worker / Scheduler"]
        ADAPTERS["Read-Only Integration Adapters"]
        MAP["External Resource Mapping"]
        NORM["Normalization Layer"]
        DB[("PostgreSQL")]
        ENGINE["Deterministic Assurance Engine"]
    end

    BASELINE --> DB

    WORKER --> ADAPTERS
    ADAPTERS --> ING
    ADAPTERS --> SRC
    ADAPTERS --> INFRA

    ADAPTERS --> MAP --> NORM --> DB

    DB --> ENGINE
    ENGINE --> DB

    USER --> UI --> API --> DB
```

## Concept

```text
EXPECTED CUSTOMER SERVICE
          +
LIVE SECURITY / TELEMETRY
          +
LIVE INFRASTRUCTURE HEALTH
          ↓
NORMALIZED OBSERVATIONS
          ↓
DETERMINISTIC ASSURANCE
          ↓
HEALTHY / WARNING / CRITICAL / UNKNOWN
          ↓
SOC ENGINEERING OPERATIONAL VIEW
```

OpsX is an operational assurance layer. It does not replace SIEM/Orryx, EDR, AWS/CloudWatch or other monitoring systems.
