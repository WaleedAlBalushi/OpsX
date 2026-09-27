# OpsX Data Flow

**Status:** Working MVP data-flow contract  
**Last Updated:** 2026-09-27

## 1. Expected-State Flow

```text
Baseline / Inventory Source
        ↓
Connector / Controlled Import
        ↓
Validation
        ↓
PostgreSQL Baseline
```

Expected state must preserve provenance.

## 2. Live Observation Flow

```text
Worker / Scheduler
        ↓
Connector
        ↓
External System
        ↓
Resource Mapping
        ↓
Normalization
        ↓
Canonical Observation / Operational Event
        ↓
PostgreSQL
```

Collection is independent of frontend requests.

## 3. First Reference Pipeline

```text
Source / Host
    ↓
Collector
    ↓
Transport / VPN
    ↓
SIEM / Indexer
    ↓
Internal Processing / Error Signals
```

OpsX may observe each stage through one or more connectors. Missing evidence must not become false Healthy state.

## 4. Operational Error Flow

```text
SIEM / Platform Error Source
        ↓
Connector
        ↓
Normalize OperationalEvent
        ↓
Deterministic Event Rule
        ↓
IGNORE / INFO / WARNING / CRITICAL
        ↓
Assurance Finding / UI
```

Known-noise suppression must be configurable and explainable.

## 5. Assurance Evaluation

```text
Expected Baseline
      +
Observations / Operational Events
      +
Rules / Configuration
        ↓
Assurance Engine
        ↓
Assurance Results
```

The engine must produce deterministic, explainable results.

## 6. Dependency / Impact Flow

```text
Current unhealthy component
        +
Known dependencies
        ↓
Affected service/environment/customer view
```

Impact is based on explicit relationships and does not automatically claim root cause.

## 7. Troubleshooting Context Flow

```text
Assurance Finding
        ↓
Finding / Rule Type
        ↓
Troubleshooting Guide / Runbook
        ↓
Read-only recommended checks and references
```

The MVP does not execute commands or remediation.

## 8. API / UI Flow

```text
PostgreSQL
   ↓
Backend API
   ↓
Frontend
   ↓
SOC / Security Engineer
```

The UI consumes canonical OpsX concepts, never provider-specific schemas.

## 9. Failure Flow

```text
External system unreachable
        ↓
Connector collection fails
        ↓
IntegrationHealth records failure
        ↓
Required observations become stale/unavailable
        ↓
Relevant assurance becomes Unknown or confidence is reduced
```

Existing known Critical/Warning findings elsewhere remain visible.

## 10. Mock-First Flow

```text
Synthetic Provider Response
        ↓
Mock Connector
        ↓
Mapping
        ↓
Normalization
        ↓
Persistence
        ↓
Assurance
        ↓
API / UI
```

Mocks must not bypass the real architecture.
