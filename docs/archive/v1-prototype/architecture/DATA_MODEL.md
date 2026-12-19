# OpsX Data Model

**Status:** Conceptual model aligned to the 2026-09-27 SOC Engineering findings.

`FOUNDATION_MODEL.md` contains the working detailed foundation. This document summarizes the core domain.

## Core Entities

### Customer
Managed customer/account inside the organization using OpsX.

### Environment
Customer environment such as production/test or another organization-defined boundary.

### ManagedService
A service OpsX assures.

### ManagedComponent
Vendor-neutral component representation.

Reference component/pipeline roles include:

```text
SOURCE
COLLECTOR
TRANSPORT
SIEM_INDEXER
PROCESSING
OTHER
```

These are generic roles, not vendor classes.

### ComponentDependency
Directional relationship used to model chains such as:

```text
Source -> Collector -> Transport/VPN -> SIEM/Indexer
```

### ServiceBaseline / BaselineItem
Versioned expected state, including items such as source freshness, ingestion/license limits, required components and expected dependencies.

### Integration
Configured external system connection using the common connector architecture.

### ExternalResourceMapping
Maps provider-specific identities to internal `ManagedComponent` records.

### Observation
Canonical typed fact such as:

```text
last_event_at
source_reporting
ingestion_gb_day
license_usage_percent
collector_healthy
transport_available
siem_healthy
```

### OperationalEvent
Normalized operational error/event from SIEM/platform logs.

Important fields include external code/message, component/scope, observed time, integration and provenance.

### OperationalEventRule
Deterministic rule used to classify operational events as:

```text
IGNORE
INFO
WARNING
CRITICAL
```

This supports known-noise suppression without opaque logic.

### AssuranceRule / AssuranceResult
Deterministic evaluation configuration and resulting Healthy / Warning / Critical / Unknown outcome.

### IntegrationHealth
Health/freshness of OpsX's connector/collection process, separate from managed-service health.

### TroubleshootingGuide
Read-only mapping from finding/check type to approved troubleshooting steps/runbook references.

It does not execute commands in the MVP.

## Key Relationships

```text
Customer 1 -> N Environment
Environment N <-> N ManagedService
ManagedService N <-> N ManagedComponent
ManagedComponent -> ComponentDependency -> ManagedComponent
ManagedComponent 1 -> N ExternalResourceMapping
Integration 1 -> N ExternalResourceMapping
Integration 1 -> N Observation
Integration 1 -> N OperationalEvent
AssuranceRule 1 -> N AssuranceResult
Integration 1 -> N IntegrationHealth
```

## Typed Observation Values

The first implementation should preserve semantic types with constrained columns such as:

```text
value_number
value_text
value_boolean
value_timestamp
value_json   # controlled structured values only
```

Exactly one typed value should apply per observation.

## Impact

Impact is initially derived from dependency and service relationships, not stored as a separate source of truth.

```text
Unhealthy Component
    + Dependencies
    + Service/Environment Links
    -> Affected Services / Environments / Customers
```

## History

Observations, operational events, assurance results and integration-health history should remain durable enough to explain why a result occurred and when a condition changed.

## Organization Neutrality

Core tables must not contain Beyon-specific, Splunk-specific, Sentinel-specific or other provider-specific identity fields.

Organization/vendor-specific details belong in connectors, mappings, baseline/configuration and controlled metadata.

## Next Task

Translate `FOUNDATION_MODEL.md` into the first physical PostgreSQL schema with PK/FK/nullability/unique/check constraints and indexes.
