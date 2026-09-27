# OpsX Foundation Model and Connector Contract

**Status:** Working detailed design  
**Date:** 2026-09-24

## Goal

Define the minimum provider-neutral foundation required before implementation.

Beyon-specific systems, thresholds, ownership terminology and production access remain `TBD` and must not be invented.

The core design rule is:

> External systems adapt to OpsX. OpsX core does not adapt itself separately for every provider.

---

## 1. Core Flow

```text
External System
    -> Connector
    -> External Resource Mapping
    -> Normalization
    -> Canonical Observation
    -> PostgreSQL
    -> Assurance Engine
    -> Dependency / Impact Evaluation
    -> API / UI
```

---

## 2. Minimum Domain Model

### Customer

Represents a managed customer.

Minimum fields:

- `id`
- `name`
- `status`
- `created_at`
- `updated_at`

### Environment

Represents a customer environment.

Minimum fields:

- `id`
- `customer_id`
- `name`
- optional environment classification if later confirmed
- `created_at`
- `updated_at`

Relationship:

```text
Customer 1 -> N Environment
```

### ManagedService

Represents a service OpsX assures.

Minimum fields:

- `id`
- `name`
- optional description
- lifecycle/status metadata
- `created_at`
- `updated_at`

Use a link table rather than forcing every service to belong to exactly one environment:

```text
ServiceEnvironment
- service_id
- environment_id
```

This allows one service to support one or many customer environments where shared service-delivery infrastructure exists.

### ManagedComponent

Vendor-neutral OpsX representation of a component.

Examples may include server, source, collector, pipeline, gateway, cloud resource or logical service component.

Minimum fields:

- `id`
- `name`
- `component_type`
- lifecycle/status metadata
- optional responsibility/owner reference
- `created_at`
- `updated_at`

### ServiceComponent

Links services to supporting components.

Minimum fields:

- `service_id`
- `component_id`
- optional `role`

### ComponentDependency

Directional dependency relationship.

Meaning:

```text
Dependent Component -> Required Dependency
```

Minimum fields:

- `id`
- `dependent_component_id`
- `dependency_component_id`
- optional relationship type
- provenance/source reference
- optional effective dates
- `created_at`

Rules:

- no self-link;
- duplicate active relationships should be prevented;
- cycles must be detectable even if not universally forbidden;
- dependency data must have provenance.

### ResponsibilityParty

Provider-neutral reference to the party/team responsible for a component or service.

Minimum fields:

- `id`
- `name`
- optional `party_type`

Do not hard-code Beyon / Customer / Third Party / Shared as production enums until terminology is confirmed.

### ServiceBaseline

Versioned expected state for an environment/service.

Minimum fields:

- `id`
- `environment_id`
- optional `service_id`
- `version`
- `status`
- `effective_from`
- optional `effective_to`
- provenance/source reference
- `created_at`

### BaselineItem

One expected requirement.

Minimum fields:

- `id`
- `baseline_id`
- `item_type`
- optional component/service reference
- validated `config`
- `created_at`

`config` may use constrained JSON for type-specific configuration, but validation belongs to the known `item_type`; arbitrary unvalidated JSON must not become the domain model.

---

## 3. Universal Integration Model

### Integration

One configured external system connection.

Minimum fields:

- `id`
- `name`
- `provider_key`
- `connector_key`
- `enabled`
- configuration reference
- secret reference only, never plain secret values
- `created_at`
- `updated_at`

### IntegrationCapability

Capabilities supported by an integration/connector.

Initial capability keys:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Not every connector must implement every capability.

### ExternalResourceMapping

Maps an external identity to one internal component.

Minimum fields:

- `id`
- `integration_id`
- `managed_component_id`
- `external_resource_type`
- `external_resource_id`
- optional external display name
- `created_at`
- `updated_at`

Important uniqueness:

```text
(integration_id, external_resource_type, external_resource_id)
```

One OpsX component may have mappings from several integrations.

---

## 4. Connector Contract

The exact TypeScript interface will be finalized when backend implementation begins, but every connector follows the same conceptual contract.

```text
Connector
- key
- capabilities
- testConnection()
- discoverResources()          optional capability
- collectObservations()        optional capability
- collectHealth()              optional capability
- discoverRelationships()      optional capability
- collectWorkflowContext()     optional capability
```

All connector calls must return a common envelope containing:

- integration identifier;
- collection start/end time;
- success/failure status;
- normalized results or provider records ready for normalization;
- errors in a common OpsX error shape;
- source/provenance metadata.

Transport is not fixed. A connector may use approved REST APIs, SDKs, read-only database access, polling, webhooks, controlled imports or future event/stream mechanisms.

Mock connectors must use the same contract as real connectors.

---

## 5. Canonical Observation

Every provider ultimately becomes a canonical OpsX observation.

Minimum fields:

- `id`
- `integration_id`
- optional `managed_component_id`
- optional customer/environment/service scope where required
- `metric_key`
- `value_type`
- one typed value
- optional `unit`
- `observed_at`
- `received_at`
- optional external resource reference
- optional provider metadata / raw evidence reference
- `created_at`

Supported typed-value pattern for the first implementation:

```text
value_number
value_text
value_boolean
value_timestamp
value_json     # only for controlled structured values
```

Constraint: exactly one value column must represent the observation according to `value_type`.

Examples:

```text
cpu_utilization -> number -> 82.4 -> percent
server_running  -> boolean -> true
last_event_at   -> timestamp -> 2026-09-24T11:42:00Z
instance_state  -> text -> running
```

Normalization must preserve where the fact came from and when it was observed.

---

## 6. Assurance Model Persistence

### AssuranceRule

Minimum fields:

- `id`
- `rule_type`
- `version`
- `enabled`
- validated rule configuration
- `created_at`
- `updated_at`

Rule implementation remains deterministic. Configuration may live in PostgreSQL, while rule behavior may be code-defined by `rule_type`.

### AssuranceResult

Minimum fields:

- `id`
- environment/service/component scope
- `rule_id`
- `check_type`
- `status` — Healthy / Warning / Critical / Unknown
- `data_confidence` — Complete / Partial / Stale / Unavailable
- expected representation
- actual representation
- human-readable `reason`
- input/provenance references
- `observed_at`
- `evaluated_at`
- `created_at`

### IntegrationHealth

Separate from customer/component health.

Minimum fields:

- `id`
- `integration_id`
- `status`
- `attempted_at`
- optional `succeeded_at`
- optional error code/message
- optional freshness age/details
- `created_at`

---

## 7. Derived Impact

Do not create a separate source-of-truth impact table initially.

Impact should be derived from:

```text
Current unhealthy component
    +
ComponentDependency
    +
ServiceComponent
    +
ServiceEnvironment
    -> affected services/environments/customers
```

This keeps impact explainable and traceable.

If performance later requires materialization, it must remain derived from these source relationships.

---

## 8. First Mock Scenarios

The first implementation should seed at least:

```text
Alpha  -> Healthy
Beta   -> Warning: delayed source
Gamma  -> Critical: ingestion above baseline
Delta  -> Unknown: required integration unavailable
```

And one shared-infrastructure case:

```text
COLLECTOR-02 -> Critical
    -> supports multiple managed services/environments
    -> impact query returns affected customers
```

These scenarios validate the model before any Beyon production integration is available.

---

## 9. Deferred Until Later

Do not block the first build on:

- workflow engine;
- outbound email/Teams actions;
- autonomous remediation;
- advanced audit UI;
- connector SDK packaging;
- connector version-negotiation framework;
- SLO/error-budget model;
- AI root-cause analysis;
- Kafka/Redis/event bus;
- Kubernetes.

Keep extension points, but build them only when justified.

---

## 10. Next Design Step

Translate this foundation into the first physical PostgreSQL schema:

- table names;
- PK/FK choices;
- nullability;
- unique/check constraints;
- indexes;
- baseline version constraints;
- typed observation check constraint;
- dependency indexes for impact queries;
- migration approach.

Beyon-specific values remain mock/configurable/TBD.
