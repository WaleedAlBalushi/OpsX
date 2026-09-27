# OpsX Foundation Model and Connector Contract

**Status:** Working detailed design  
**Last Updated:** 2026-09-27

## Goal

Define the minimum provider-neutral foundation for a self-hosted OpsX instance.

The first concrete reference domain is managed log-pipeline assurance, but the model must remain generic.

## Core Flow

```text
External System
    -> Connector
    -> External Resource Mapping
    -> Normalization
    -> Canonical Observation / Operational Event
    -> PostgreSQL
    -> Assurance Engine
    -> Dependency / Impact
    -> API / UI
```

## Core Domain

### Customer

A managed customer/account/service consumer inside the organization using OpsX.

Minimum fields:

- `id`
- `name`
- `status`
- timestamps

### Environment

A managed environment belonging to a customer.

- `id`
- `customer_id`
- `name`
- optional classification
- timestamps

### ManagedService

A service OpsX assures.

- `id`
- `name`
- description/status
- timestamps

Use a link table (`ServiceEnvironment`) so services can support one or multiple environments.

### ManagedComponent

Vendor-neutral component representation.

Examples:

- source/host;
- collector;
- transport/VPN endpoint/path;
- SIEM/indexer;
- internal processing component;
- cloud/server/network resource.

Minimum fields:

- `id`
- `name`
- `component_type`
- optional `pipeline_stage`
- lifecycle/status metadata
- optional responsibility reference
- timestamps

Working `pipeline_stage` values for mock/reference data may include:

```text
SOURCE
COLLECTOR
TRANSPORT
SIEM_INDEXER
PROCESSING
OTHER
```

Keep this configurable/controlled rather than vendor-specific.

### ServiceComponent

Links a service to components.

- `service_id`
- `component_id`
- optional `role`

### ComponentDependency

Directional dependency:

```text
Dependent -> Dependency
```

Example:

```text
Source -> Collector
Collector -> Transport
Transport -> SIEM/Indexer
```

Minimum fields:

- `id`
- `dependent_component_id`
- `dependency_component_id`
- optional relationship type
- provenance/source
- optional effective dates
- timestamps

Rules:

- no self-links;
- prevent duplicate active relationships;
- preserve provenance;
- detect cycles.

### ResponsibilityParty

Generic organization/team/party responsible for a service/component.

Do not hard-code one company's terminology.

### ServiceBaseline / BaselineItem

Versioned expected state.

Examples of baseline items:

- expected source exists;
- source freshness threshold;
- ingestion/license limit;
- required collector;
- required pipeline dependency;
- required SIEM/indexer service.

Baseline item configuration may use constrained JSON validated by `item_type`.

## Integration Model

### Integration

Configured external connection:

- `id`
- `name`
- `provider_key`
- `connector_key`
- `enabled`
- config reference
- secret reference only
- timestamps

### IntegrationCapability

Initial conceptual capabilities:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

### ExternalResourceMapping

Maps external identities to `ManagedComponent`.

Unique external identity:

```text
(integration_id, external_resource_type, external_resource_id)
```

One internal component may have mappings from several systems.

## Connector Contract

Conceptual interface:

```text
Connector
- key
- capabilities
- testConnection()
- discoverResources()          optional
- collectObservations()        optional
- collectHealth()              optional
- discoverRelationships()      optional
- collectWorkflowContext()     optional
```

Every collection result should preserve:

- integration ID;
- collection start/end;
- success/failure;
- records/results;
- normalized/common errors;
- provenance.

Mock and real connectors use the same contract.

## Canonical Observation

Minimum fields:

- `id`
- `integration_id`
- optional `managed_component_id`
- optional customer/environment/service scope
- `metric_key`
- `value_type`
- exactly one typed value
- optional unit
- `observed_at`
- `received_at`
- optional external resource reference
- optional provider metadata/evidence reference
- timestamps

Typed values:

```text
value_number
value_text
value_boolean
value_timestamp
value_json   # only for controlled structured values
```

Reference metrics may include:

```text
last_event_at
source_reporting
collector_healthy
transport_available
siem_healthy
ingestion_gb_day
license_usage_percent
```

## Operational Error Model

OpsX also needs normalized operational error/event records because SIEM/platform error logs may contain important signals plus ignorable noise.

### OperationalEvent

Minimum fields:

- `id`
- `integration_id`
- optional component/environment/service scope
- `event_type`
- `external_code` where available
- `message`
- optional structured metadata
- `observed_at`
- `received_at`
- provenance/reference

### OperationalEventRule

Deterministic configurable classification rule.

Minimum fields:

- `id`
- `rule_key`
- match criteria/config
- action/classification:
  - `IGNORE`
  - `WARNING`
  - `CRITICAL`
  - optional `INFO`
- version/enabled
- timestamps

Rules must explain why an event was ignored or surfaced.

## Assurance Persistence

### AssuranceRule

- `id`
- `rule_type`
- `version`
- enabled
- validated config
- timestamps

### AssuranceResult

- `id`
- environment/service/component scope
- rule reference
- check type
- pipeline stage where relevant
- `status`: Healthy / Warning / Critical / Unknown
- `data_confidence`: Complete / Partial / Stale / Unavailable
- expected representation
- actual representation
- reason
- provenance/input references
- observed/evaluated timestamps

### IntegrationHealth

Separate from service/component health.

Track attempt, last success, state/error and freshness.

## Guided Troubleshooting Model

First version is read-only.

### Runbook / TroubleshootingGuide

Conceptually stores:

- `id`
- finding/check type or rule type
- title/description
- ordered troubleshooting steps
- optional approved command/reference text
- optional external documentation link/reference
- version/enabled

It must not execute commands in the MVP.

Example mapping:

```text
SOURCE_NOT_REPORTING
  -> check last event
  -> check collector
  -> check transport
  -> check SIEM/indexer
  -> check related errors
```

## Derived Impact

Initially derive impact from:

```text
Unhealthy component
    + ComponentDependency
    + ServiceComponent
    + ServiceEnvironment
    -> affected services/environments/customers
```

Do not store an independent impact source of truth unless performance later requires materialization.

## First Mock Scenarios

Seed at least:

```text
Healthy pipeline
Host/source not reporting
Ingestion/license limit exceeded
SIEM operational error
Known benign error ignored
Integration unavailable -> Unknown / reduced confidence
Shared collector failure -> multiple affected environments
```

## Deferred

Do not block the first build on:

- remediation;
- workflow builder;
- outbound notifications;
- multi-tenant SaaS;
- AI root cause;
- Kafka/Redis;
- Kubernetes;
- connector SDK packaging/version negotiation.

## Next Design Step

Translate this model into the physical PostgreSQL schema with PK/FK/nullability/unique/check constraints and indexes, then begin the real backend/PostgreSQL implementation.
