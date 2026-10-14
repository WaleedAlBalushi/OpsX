# OpsX Provider-Neutral Integrations — Current Implementation

**Updated 2026-10-14.** Older September statement "Splunk connector not yet implemented" is superseded: mock connector and **Splunk development-lab connector** exist. Production-approved Splunk/Sentinel/AWS deployments and other providers are not yet established.

## Principle

**New technology should normally mean a new connector and mapping, not a redesign of OpsX.** The platform stores canonical typed observations, discovered resources, operational events, integration health, customer baseline expectations, and assurance results independent of any vendor-specific API name.

## Connector API

`backend/src/integrations/core/connector.ts` defines:

```text
Connector.key
Connector.capabilities[]
Connector.testConnection()
Connector.discoverResources?()
Connector.collectObservations?()
Connector.collectOperationalEvents?()
```

Vocabulary includes `TEST_CONNECTION`, `DISCOVER_RESOURCES`, `COLLECT_OBSERVATIONS`, `COLLECT_OPERATIONAL_EVENTS`, `COLLECT_HEALTH`, `DISCOVER_RELATIONSHIPS`, `COLLECT_WORKFLOW_CONTEXT`, but declaration != implemented callback for every provider. `ConnectorBatch` conveys records, completeness (`COMPLETE/PARTIAL/UNKNOWN`), optional cursor/metadata. `NormalizedObservation` supports numeric/text/boolean/time/JSON values with metric key, observed time, unit and provider metadata.

## Execution and persistence

```mermaid
flowchart LR
  Integration[Enabled Integration] --> Registry[Connector Registry]
  Registry --> Check[Connection Test]
  Check --> Discover[Resource Discovery]
  Discover --> Collect[Observations + Events]
  Collect --> Normalize[Canonical Normalization]
  Normalize --> Map[External Resource Mappings]
  Map --> DB[(PostgreSQL)]
  Check --> Health[Integration Health]
  Collect --> Health
  Health --> DB
```

`ConnectorRunner` attempts connection, optional discovery, optional observations and events, persists each and records success/failure. Currently runner processing is sequential per enabled integration. Provider errors must never be converted to component "DOWN" without component evidence.

## Implemented adapters

- **Mock:** tests canonical runner, mapping and normalization with intentionally synthetic event/health data. Still in repository; do not confuse with current full BOTSv3 scenarios.
- **Splunk:** REST export searches for host discovery, last event timestamps, estimated raw event size/count, index-level license usage when available, diagnostic counts and `_internal` operational events. Credentials are supplied at runtime; see `SPLUNK_CONNECTOR.md` for query meaning and limitations.

## Unimplemented or unapproved production connectors

Sentinel, AWS production monitoring, Azure/M365, dedicated VPN/collector monitors, EDR integrations and proprietary SIEMs remain **candidates**, not existing generalized production support. In particular the lab's `ec2_status_check_failed_max` resource replay is not a working AWS account connector.

## Implementing an adapter

1. Document exact authorized system/API and least-privilege **read-only** permissions.
2. Define and validate credentials/config in `ConnectorRegistry` / connector constructor, not frontend.
3. Normalize stable provider identities (type, ID), timestamps, metrics/units and events.
4. Map to canonical managed components; avoid vendor IDs as new columns in domain model.
5. Define behavior for complete/partial/unavailable discovery, errors, timeouts, rate limits, retries and deduplication.
6. Set valid observation timestamps; never claim a 2018 event is currently fresh without explicit time-replay provenance.
7. Add integration health and rule-specific baseline mapping.
8. Verify connector cannot mutate external monitoring systems; do not enable active scanning or commands as a default.
9. Write unit/integration tests for missing data, stale values, permission failure, invalid provider response and duplication.
10. Update docs, feature matrix, diagrams and evaluation scenarios.

## Required provider document fields

System name/version, purpose, auth and secret storage, minimum permissions, API endpoints/search queries, capabilities, external resource identities, field names and units, timestamps/timezones, data minimization/redaction, interval, freshness, mapping approach, retry/rate limits, partial coverage, expected baselines, integration health, security and known limitations.

## Invariants

No secrets in Git; do not return credentials or bulk raw sensitive event payloads in API; connector unavailable != monitored host down; provider metric reported != complete monitoring coverage. Keep platform/index-wide Splunk metrics separate from customer-specific estimates.