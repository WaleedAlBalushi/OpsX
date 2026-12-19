# OpsX Data Model

**Status:** Conceptual model — detailed PostgreSQL schema is the next design task.

This document defines domain concepts and relationships. It intentionally does **not** lock exact SQL types/tables where design work is still required.

---

## 1. Core Entities

### Customer

Represents a managed customer.

Conceptual fields:

- `id`
- display/name reference appropriate for approved environment
- lifecycle/status metadata

### Environment

Represents a managed environment belonging to a customer.

Examples might include production/test or another Beyon-defined environment boundary.

Conceptual relationship:

```text
Customer 1 ---- N Environment
```

### ServiceBaseline

Represents an approved expected state for a customer environment.

Important future design questions:

- versioning,
- effective dates,
- draft/approved state,
- source/provenance.

### BaselineItem

Represents one expected requirement within a baseline.

Examples:

- ingestion allowance,
- expected source,
- required server/component,
- expected service capability.

Do not make `BaselineItem` so generic that validation becomes impossible. The detailed typed model must be designed before implementation.

### ManagedComponent

Internal OpsX representation of something being assured.

Examples:

- server,
- firewall log source,
- database source,
- ingestion service/logical component,
- cloud resource.

A component is vendor-neutral inside OpsX.

### ExternalResourceMapping

Maps provider/integration-specific identities to a `ManagedComponent`.

Conceptually:

```text
ManagedComponent 1 ---- N ExternalResourceMapping
Integration       1 ---- N ExternalResourceMapping
```

Example:

```text
ManagedComponent SERVER-01
  -> AWS / i-12345
  -> MonitoringPlatform / host-00982
```

### Integration

Represents an external data provider/configuration.

Examples are not final until confirmed with Beyon.

Conceptual metadata:

- integration type/provider,
- enabled state,
- configuration reference,
- capabilities/data domains.

Secrets must not be stored as plain values in normal application records.

### Observation

A normalized actual-state fact collected from an integration.

Conceptual fields:

- customer/environment reference,
- component reference where applicable,
- metric key,
- typed value,
- unit where applicable,
- observed time,
- received time,
- integration/source reference,
- optional provider health/alarm metadata.

### AssuranceRule

Represents deterministic evaluation logic/configuration.

The exact split between code-defined rule types and persisted rule configuration is not finalized.

Rules must be versionable/explainable enough to reconstruct decisions.

### AssuranceResult

Represents the outcome of evaluating expected state/rules against observations.

Conceptual fields:

- scope/customer/environment/component,
- check type,
- expected representation,
- actual representation,
- status,
- reason,
- rule/version reference,
- observed/input time,
- evaluated time,
- data confidence/freshness.

### IntegrationHealth

Represents the health of OpsX's connection/collection process for an integration.

This is separate from customer/component health.

---

## 2. Conceptual Relationships

```mermaid
erDiagram
    CUSTOMER ||--o{ ENVIRONMENT : has
    ENVIRONMENT ||--o{ SERVICE_BASELINE : has
    SERVICE_BASELINE ||--|{ BASELINE_ITEM : contains
    ENVIRONMENT ||--o{ MANAGED_COMPONENT : contains
    MANAGED_COMPONENT ||--o{ EXTERNAL_RESOURCE_MAPPING : maps
    INTEGRATION ||--o{ EXTERNAL_RESOURCE_MAPPING : identifies
    INTEGRATION ||--o{ OBSERVATION : produces
    MANAGED_COMPONENT ||--o{ OBSERVATION : receives
    ENVIRONMENT ||--o{ ASSURANCE_RESULT : has
    MANAGED_COMPONENT ||--o{ ASSURANCE_RESULT : may_have
    ASSURANCE_RULE ||--o{ ASSURANCE_RESULT : produces
    INTEGRATION ||--o{ INTEGRATION_HEALTH : has
```

This is conceptual, not a final physical schema.

---

## 3. Typed Observation Values

Observation values must preserve semantics.

Examples:

```text
cpu_utilization -> number
last_event_at   -> timestamp
server_running  -> boolean
instance_state  -> status/string/enum-like value
```

Do not reduce every observation to generic text.

Potential PostgreSQL implementation patterns to evaluate:

1. typed nullable columns (`value_number`, `value_timestamp`, `value_boolean`, etc.);
2. typed value table hierarchy;
3. carefully constrained `jsonb` for selected structured values.

The final approach must prioritize:

- validation,
- queryability,
- indexing,
- clarity,
- future integration extensibility.

Provider-specific JSON may be retained as supplemental metadata where justified, but must not become the primary domain model.

---

## 4. Baseline Versioning

A baseline is business-important expected state. The system should not silently rewrite historical expectations.

The detailed design should evaluate:

- `version`,
- `effective_from`,
- optional `effective_to`,
- approval/status,
- source/provenance,
- who/what imported it.

Historical assurance should remain interpretable against the baseline effective at that time.

---

## 5. Current State vs History

Initial approach:

- historical observations/results remain the source of truth;
- latest state is queried from PostgreSQL using appropriate indexes.

Do not add a separate current-state datastore yet.

If pilot-scale performance later requires it, consider:

- materialized current-state table/view,
- maintained latest-result representation,
- cache.

Any such optimization must remain derived from durable history.

---

## 6. Customer/Environment Separation

OpsX is an internal Beyon application, not currently a customer-facing SaaS tenancy model.

Every customer-scoped domain record must carry a clear path to its customer/environment.

Do not assume separate database/schema per customer unless security requirements demand it.

---

## 7. Indexing Considerations for Detailed Design

Likely query patterns include:

- latest assurance results by environment,
- current unhealthy results,
- recent observations by component/metric,
- last-seen observation per source,
- integration last-success/failure,
- assurance history over a time range.

Final indexes will follow the physical schema and real query design.

---

## 8. Data Retention

Retention periods are TBD — Confirm with Beyon/SOC Engineering.

The design should distinguish:

- high-volume observations,
- assurance results,
- integration-health events,
- configuration/baseline history.

Do not invent retention periods.

---

## 9. Next Data-Model Task

Design the detailed PostgreSQL model for:

- Customer
- Environment
- ServiceBaseline
- BaselineItem
- ManagedComponent
- ExternalResourceMapping
- Integration
- Observation
- AssuranceRule/configuration
- AssuranceResult
- IntegrationHealth

The next design must include keys, constraints, baseline versioning, observation value typing, timestamps, indexes, deletion/retention behavior and customer/environment scoping.
