# OpsX Integrations

**Status:** Integration framework planning. Real authoritative systems are still TBD.

## Purpose

OpsX consumes existing operational data rather than recreating the systems that generate/monitor it.

The integration architecture is deliberately provider-neutral so OpsX can support different technologies without redesigning the platform each time.

Core principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

Conceptually:

```text
External System
    -> Connector / Adapter
    -> External Resource Mapping
    -> Normalization
    -> Canonical OpsX Domain / Observation
    -> Assurance / Dependency / Impact
```

Every external provider must be isolated behind an integration connector/adapter and normalized before core OpsX logic consumes it.

---

## Current Expected Data Domains

| Data Domain | Authoritative System |
|---|---|
| Customer/service baseline | TBD |
| GB/day / ingestion | TBD |
| Source reporting / last event | TBD |
| Customer infrastructure/server health | TBD |
| Beyon service-delivery infrastructure | TBD |
| AWS/cloud metrics where applicable | TBD |
| External ticket/workflow context | Optional / TBD |
| EDR/collectors/future areas | Future / TBD |

Do not convert these TBDs into assumptions.

---

## Supported Integration Patterns

OpsX should not assume every system exposes the same interface. The connector boundary should allow the integration mechanism required by the approved system, including where appropriate:

- REST/HTTP APIs,
- cloud/provider SDKs,
- approved read-only database views/queries,
- scheduled polling,
- webhooks/event delivery,
- controlled file/CSV import for pilot/bootstrap scenarios,
- future event/stream integrations only when justified.

Supporting these patterns means the architecture can accommodate different systems. It does not mean every pattern must be implemented in the MVP.

---

## Connector Capability Model

Connectors should expose only the capabilities relevant to the provider rather than forcing every connector to implement unrelated operations.

Potential capabilities include:

- `CONNECTION_TEST`
- `RESOURCE_DISCOVERY`
- `OBSERVATION_COLLECTION`
- `HEALTH_AND_ALARMS`
- `RELATIONSHIP_DISCOVERY`
- `TICKET_CONTEXT`
- `INTEGRATION_HEALTH`

Future outbound capabilities may include approved notifications or ticket creation, but these are separate from the current read-only collection contract.

The exact TypeScript/Python interface and capability names are not locked until the backend stack and detailed design are finalized.

---

## Canonical OpsX Model

Provider data must be converted into stable OpsX concepts before assurance logic consumes it.

Example provider differences:

```text
Provider A: state=running
Provider B: status=UP
Provider C: availability=true
```

After normalization, OpsX should work with a consistent internal representation.

Likewise, observations should preserve typed values such as numbers, timestamps, booleans and states rather than reducing everything to text.

The assurance engine, impact logic and frontend must not require knowledge of provider-specific schemas.

---

## Adapter Principles

A connector/adapter should conceptually support the capabilities it needs, such as:

- connection/credential validation,
- collection of external resources,
- collection of observations,
- provider alarm/health collection,
- relationship/dependency collection where available,
- ticket/workflow-context collection where approved,
- integration/collection health reporting,
- mapping provider data into canonical OpsX structures.

The exact code interface is not locked yet.

---

## Read-Only Requirement

MVP real integrations are read-only.

Do not request or use write/remediation permissions merely because an API supports them.

Access requests to SOC Engineering should identify:

- exact data required,
- exact system,
- read-only permission needed,
- why it is required,
- collection frequency,
- what OpsX stores,
- how the data is used.

Future outbound notification/action connectors require explicit approval and separate design. They do not change the current read-only integration boundary.

---

## Mock-First Requirement

For every MVP data domain, support a mock/synthetic connector until real access is approved.

Mock connectors must pass through the same path as real connectors:

```text
connector
-> resource mapping
-> normalization
-> persistence
-> assurance
-> integration health
```

Mocks should include failure scenarios, not only perfect Healthy data.

---

## Resource Mapping

Provider identities must map to internal OpsX `ManagedComponent` identities.

Examples:

```text
AWS i-12345 -> COLLECTOR-02
Monitoring host-00982 -> COLLECTOR-02
```

A single OpsX component may therefore have mappings in multiple integrations.

Provider-specific IDs should not be added as one-off columns to the core component model for every technology.

---

## Provenance

Normalization must not erase where data came from.

For relevant observations/results OpsX should preserve enough provenance to explain:

- which integration supplied the data,
- which external resource was mapped,
- when the provider observed the value,
- when OpsX received it,
- provider/raw metadata where justified for troubleshooting.

The exact raw-payload retention policy remains TBD and must respect Beyon data-governance requirements.

---

## Integration Health

Track separately from customer/component health:

- last attempt,
- last success,
- error/failure state,
- freshness,
- affected data domain.

Integration failure must never become false Healthy customer state.

---

## Future Output / Action Connectors

OpsX may later support approved outbound connectors for capabilities such as:

- email,
- Microsoft Teams or another collaboration channel,
- webhooks,
- approved external ticket creation.

These belong behind a separate outbound/action connector boundary so workflow logic is not coupled to one provider.

Autonomous remediation is not part of the current MVP.

---

## Per-Integration Documentation Template

Create one file per approved real integration.

Suggested filename:

```text
<provider-or-system>.md
```

Each file should include:

1. purpose and data domain;
2. system owner/contact role;
3. authentication method;
4. minimum read-only permissions;
5. transport/interface used;
6. connector capabilities;
7. endpoints/resources used;
8. fields collected;
9. collection frequency;
10. external resource mapping;
11. normalization mapping;
12. retry/rate-limit behavior;
13. integration-health behavior;
14. data freshness rules;
15. sensitive-data handling;
16. mock/test strategy;
17. known limitations;
18. open questions.

Never place credentials/secrets in integration documentation.
