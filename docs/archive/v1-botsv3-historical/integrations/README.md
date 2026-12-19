# OpsX Integrations

**Status:** Implemented generic integration foundation; real vendor connectors pending approved access  
**Last Updated:** 2026-09-29

## Principle

OpsX is provider-neutral.

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

External systems connect through adapters/connectors and are normalized before assurance or UI logic consumes their data.

## Current Integration Architecture

```text
Integration Record
    -> Connector Registry
    -> Connector Instance
    -> Connection Test
    -> Capability Collection
    -> Normalization
    -> Resource Mapping
    -> PostgreSQL
```

The same path is used by the current mock connector and is intended for future real connectors.

## Current Connector Capability Vocabulary

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_OPERATIONAL_EVENTS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Connectors may implement only the capabilities they need.

## Current Mock Connector

The mock connector is not a shortcut around the architecture. It exercises the real connector runner and normalization path.

Current observations include:

```text
host/server-04
  -> last_event_at = current timestamp

collector/collector-01
  -> operational_state = UP

vpn/vpn-01
  -> operational_state = DEGRADED
```

Current operational events include:

```text
KNOWN_NOISE
INDEXING_FAILURE
NORMAL_EVENT
```

`INDEXING_FAILURE` is associated with `collector/collector-01`, allowing OpsX to map the event to `COLLECTOR-01` and expose impact information.

## External Resource Mapping

Provider identities are mapped to canonical managed components through `external_resource_mappings`.

Example:

```text
External:
  type = collector
  id   = collector-01

OpsX:
  ManagedComponent = COLLECTOR-01
```

This prevents vendor-specific IDs from leaking into the core schema as custom columns.

## Canonical Observation Contract

Normalized observations support stable concepts such as:

```text
external resource identity
metric key
value type
number/text/boolean/timestamp/json value
unit
observed timestamp
provider metadata
```

Current value types include:

```text
NUMBER
TEXT
BOOLEAN
TIMESTAMP
JSON
```

## Canonical Operational Event Contract

Normalized operational events support:

```text
external resource type/id
event type
external code
message
observed timestamp
metadata
```

Classification happens after normalization.

## Integration Health

The connector runner records success/failure independently of managed component health.

Current MVP behavior primarily records connector-cycle health under:

```text
COLLECT_OBSERVATIONS
```

This is sufficient for the MVP but should evolve toward per-capability health when real connectors need independent observation/event/health failure reporting.

Core semantic rule:

```text
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
```

## Current Reference Domains

OpsX currently models integration data for:

- source/host reporting;
- ingestion/package usage;
- collector health;
- transport/VPN health;
- operational platform/SIEM events.

Real SIEM/indexer vendor integration is intentionally deferred until approved access and data sources are known.

## Real Connector Requirements

Every real connector should document:

1. provider/system purpose;
2. authentication method;
3. minimum read-only permissions;
4. transport/API mechanism;
5. supported capabilities;
6. resource identities;
7. collected fields;
8. polling/collection interval;
9. external-to-canonical mapping;
10. normalization rules;
11. retry/rate-limit handling;
12. integration-health semantics;
13. data freshness expectations;
14. sensitive-data handling;
15. test/mock strategy;
16. known limitations.

## Security Requirements

- credentials must never be committed;
- connectors should use read-only permissions wherever possible;
- secret values belong in approved runtime secret configuration;
- provider payloads should not be exposed through the API unless specifically justified;
- connector failure must not create false Healthy assurance.

## Not Yet Implemented

- Splunk connector;
- Microsoft Sentinel connector;
- AWS connector;
- production collector/VPN monitoring connectors;
- automatic discovery/relationship synchronization;
- per-capability integration health;
- webhook/stream ingestion.

These are post-MVP connector work, not missing core architecture.
