# OpsX Data Flow

**Status:** Implemented backend MVP flow  
**Last Updated:** 2026-09-29

## End-to-End Runtime Flow

```text
External / Mock System
        |
        v
Connector Registry
        |
        v
Connector Instance
        |
        +-----------------------------+
        |                             |
        v                             v
NormalizedObservation      NormalizedOperationalEvent
        |                             |
        v                             v
External Resource Mapping      Event Classification
        |                             |
        v                             v
Canonical Scope/Component      Resource Mapping
        |                             |
        +-------------+---------------+
                      |
                      v
                 PostgreSQL
                      |
                      v
                Assurance Runner
                      |
          +-----------+------------+
          |           |            |
          v           v            v
Source Freshness  Ingestion     Component Health
          \           |            /
           \          |           /
            +---------+----------+
                      |
                      v
               Assurance Results
                      |
          +-----------+-------------+
          |                         |
          v                         v
      REST API                Impact / Guides
          |
          v
        Frontend
```

## Worker Cycle

Each worker cycle performs:

1. load enabled integrations;
2. instantiate the configured connector;
3. test connection;
4. collect observations if supported;
5. normalize/persist observations;
6. collect operational events if supported;
7. classify and persist events;
8. map event resources to canonical components where possible;
9. record integration health;
10. run assurance evaluators;
11. persist results and evidence links.

## Observation Flow

A normalized observation carries stable fields such as:

```text
externalResourceType
externalResourceId
metricKey
valueType
value
unit
observedAt
providerMetadata
```

The observation repository uses `external_resource_mappings` to associate external identities with canonical managed components.

Examples:

```text
host/server-04
    -> SERVER-04
    -> last_event_at
```

```text
collector/collector-01
    -> COLLECTOR-01
    -> operational_state=UP
```

```text
vpn/vpn-01
    -> VPN-01
    -> operational_state=DEGRADED
```

Service-level telemetry can also be stored without a component, as used by the ingestion-usage scenario.

## Operational Event Flow

```text
Provider Event
  -> NormalizedOperationalEvent
  -> deterministic rule match
  -> classification
  -> optional external-resource mapping
  -> persisted operational_events row
  -> API component + impact link
```

Current example:

```text
INDEXING_FAILURE
  -> CRITICAL
  -> external resource collector/collector-01
  -> COLLECTOR-01
  -> /impact/<collector-id>
```

Older events created before resource mapping was introduced may legitimately have no component association.

## Assurance Flow

### Source Freshness

```text
Baseline SOURCE_FRESHNESS
  + latest last_event_at
  + latest mapped integration health
  -> deterministic decision
  -> assurance_results
  -> evidence link to observation
```

### Ingestion Usage

```text
Service baseline INGESTION_USAGE
  + latest service NUMBER observation
  + latest integration health
  -> usage percentage
  -> HEALTHY/WARNING/CRITICAL/UNKNOWN
```

### Component Health

```text
Baseline COMPONENT_HEALTH
  + latest operational_state text observation
  + latest mapped integration health
  -> HEALTHY/WARNING/CRITICAL/UNKNOWN
```

## Dependency / Impact Flow

```text
Selected managed component
  -> load active component_dependencies
  -> traverse dependent direction
  -> return direct + transitive affected components
```

The source component is not returned as its own affected component. Cycles and self-dependencies are handled safely.

## Troubleshooting Flow

```text
Assurance Result
  -> findingKey
  -> /troubleshooting/:findingKey
  -> guide
  -> ordered safe investigation steps
```

Troubleshooting is informational only in the MVP.

## API Consumption

The frontend consumes canonical API results rather than provider-specific records or direct database queries.

Key routes:

```text
/overview
/assurance
/operational-events
/integration-health
/impact/:componentId
/troubleshooting/:findingKey
```

## Failure Semantics

Important behavior:

```text
No evidence        -> UNKNOWN, not HEALTHY
Connector failure  -> integration problem, not automatic customer outage
Known Critical     -> remains visible even if unrelated data is Unknown
```
