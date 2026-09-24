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

### ManagedService

Represents a managed or service-delivery service that OpsX assures.

Examples may include managed log collection or another Beyon-defined service boundary.

A service may belong to one customer environment or may depend on shared Beyon infrastructure.

The exact service taxonomy is TBD — Confirm with SOC Engineering/Beyon.

### ServiceBaseline

Represents an approved expected state for a customer environment/service.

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
- expected service capability,
- expected dependency or coverage where appropriate.

Do not make `BaselineItem` so generic that validation becomes impossible. The detailed typed model must be designed before implementation.

### ManagedComponent

Internal OpsX representation of something being assured.

Examples:

- server,
- firewall log source,
- database source,
- ingestion service/logical component,
- cloud resource,
- collector,
- pipeline,
- gateway.

A component is vendor-neutral inside OpsX.

The model should support responsibility/ownership metadata. Working categories such as Beyon / Customer / Third Party / Shared must be validated before becoming fixed enums.

### ComponentDependency

Represents an explicit directional dependency between components/services.

Conceptually:

```text
Dependent -> Dependency
```

Example:

```text
Managed Log Collection -> Collector-02
Collector-02 -> AWS EC2 resource
```

The detailed design must define:

- dependency direction,
- relationship type where needed,
- source/provenance,
- effective/valid dates if relationships can change,
- customer/service scoping,
- prevention of invalid self-links/cycles where appropriate.

Dependencies support explainable impact/blast-radius queries. They do not by themselves prove root cause.

### ExternalResourceMapping

Maps provider/integration-specific identities to a `ManagedComponent`.

Conceptually:

```text
ManagedComponent 1 ---- N ExternalResourceMapping
Integration       1 ---- N ExternalResourceMapping
```

Example:

```text
ManagedComponent COLLECTOR-02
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

- customer/environment/service reference where applicable,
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

- scope/customer/environment/service/component,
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

### Impact View / Derived Impact

Impact/blast-radius information should initially be derived from persisted dependency relationships plus current assurance state rather than stored as an independent source of truth unless the detailed design identifies a concrete need.

Example query:

```text
Unhealthy component
    -> known dependents
    -> affected managed services
    -> affected customer environments
```

Any materialized impact representation must remain traceable to the dependency records and assurance results that produced it.

### Future Workflow Configuration

Future notification/workflow configuration may require concepts such as trigger, condition and approved action/channel.

This is not required to block the MVP data model. Do not add remediation-oriented entities prematurely.

---

## 2. Conceptual Relationships

```mermaid
erDiagram
    CUSTOMER ||--o{ ENVIRONMENT : has
    ENVIRONMENT ||--o{ MANAGED_SERVICE : receives
    ENVIRONMENT ||--o{ SERVICE_BASELINE : has
    SERVICE_BASELINE ||--|{ BASELINE_ITEM : contains
    ENVIRONMENT ||--o{ MANAGED_COMPONENT : contains_or_uses
    MANAGED_SERVICE ||--o{ MANAGED_COMPONENT : supported_by
    MANAGED_COMPONENT ||--o{ COMPONENT_DEPENDENCY : dependent
    MANAGED_COMPONENT ||--o{ COMPONENT_DEPENDENCY : dependency
    MANAGED_COMPONENT ||--o{ EXTERNAL_RESOURCE_MAPPING : maps
    INTEGRATION ||--o{ EXTERNAL_RESOURCE_MAPPING : identifies
    INTEGRATION ||--o{ OBSERVATION : produces
    MANAGED_COMPONENT ||--o{ OBSERVATION : receives
    ENVIRONMENT ||--o{ ASSURANCE_RESULT : has
    MANAGED_SERVICE ||--o{ ASSURANCE_RESULT : may_have
    MANAGED_COMPONENT ||--o{ ASSURANCE_RESULT : may_have
    ASSURANCE_RULE ||--o{ ASSURANCE_RESULT : produces
    INTEGRATION ||--o{ INTEGRATION_HEALTH : has
```

This is conceptual, not a final physical schema.

---

## 3. Responsibility / Ownership

OpsX needs to distinguish responsibility for managed/service-delivery components where that information is authoritative.

Working categories to validate may include:

- Beyon,
- Customer,
- Third Party,
- Shared.

The detailed model should decide whether responsibility belongs directly on `ManagedComponent`, through a separate responsibility/owner entity, or through another controlled relationship.

Do not invent team names, ownership hierarchies or customer responsibility rules that have not been confirmed.

---

## 4. Typed Observation Values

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

## 5. Baseline Versioning and Drift

A baseline is business-important expected state. The system should not silently rewrite historical expectations.

The detailed design should evaluate:

- `version`,
- `effective_from`,
- optional `effective_to`,
- approval/status,
- source/provenance,
- who/what imported it.

Historical assurance should remain interpretable against the baseline effective at that time.

The model should preserve a path for explainable baseline-drift findings such as:

- expected component missing,
- new unrecognized component observed,
- expected service coverage no longer matching observed inventory.

Baseline drift should use the normal assurance/explainability model where possible rather than creating an unrelated opaque scoring system.

---

## 6. Current State vs History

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

## 7. Customer/Environment Separation

OpsX is an internal Beyon application, not currently a customer-facing SaaS tenancy model.

Every customer-scoped domain record must carry a clear path to its customer/environment.

Shared Beyon service-delivery components may legitimately relate to more than one customer environment; the model must support this without duplicating the component into false customer-specific copies.

Do not assume separate database/schema per customer unless security requirements demand it.

---

## 8. Indexing Considerations for Detailed Design

Likely query patterns include:

- latest assurance results by environment/service/component,
- current unhealthy results,
- recent observations by component/metric,
- last-seen observation per source,
- integration last-success/failure,
- assurance history over a time range,
- direct dependencies/dependents for a component,
- which customers/services depend on an unhealthy shared component,
- components by responsibility/owner where supported.

Final indexes will follow the physical schema and real query design.

---

## 9. Data Retention

Retention periods are TBD — Confirm with Beyon/SOC Engineering.

The design should distinguish:

- high-volume observations,
- assurance results,
- integration-health events,
- configuration/baseline history,
- dependency/ownership history if relationships are time-sensitive.

Do not invent retention periods.

---

## 10. Next Data-Model Task

Design the detailed PostgreSQL model for:

- Customer
- Environment
- ManagedService
- ServiceBaseline
- BaselineItem
- ManagedComponent
- responsibility/ownership representation
- ComponentDependency / service relationships
- ExternalResourceMapping
- Integration
- Observation
- AssuranceRule/configuration
- AssuranceResult
- IntegrationHealth
- derived impact/blast-radius query strategy
- baseline-drift representation where justified

The next design must include keys, constraints, baseline versioning, observation value typing, timestamps, indexes, deletion/retention behavior, customer/environment/service scoping, dependency direction/provenance and responsibility representation.
