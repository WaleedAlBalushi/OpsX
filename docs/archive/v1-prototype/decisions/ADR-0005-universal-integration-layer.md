# ADR-0005: Universal Integration Layer

**Status:** Accepted  
**Date:** 2026-09-24

## Context

OpsX must integrate with several types of operational systems, but the exact Beyon systems and interfaces are not yet fully known. Different providers may expose REST APIs, cloud SDKs, database views, webhooks, files/imports or other interfaces.

If provider-specific logic leaks into the assurance engine, database model or frontend, each new integration would force broad application changes and make the platform difficult to extend.

## Decision

OpsX will use a provider-neutral integration architecture.

Every external system is isolated behind a connector/adapter that maps provider-specific data into a canonical OpsX domain model.

The core rule is:

> New technology should normally require a new connector and mapping, not a redesign of OpsX.

The integration flow is conceptually:

```text
External System
    -> Connector / Adapter
    -> External Resource Mapping
    -> Normalization
    -> Canonical OpsX Observation / Domain Data
    -> Assurance / Dependency / Impact
```

The connector contract will be capability-based. A connector implements only the capabilities relevant to that system, for example:

- connection testing,
- resource/inventory discovery,
- observation/metric collection,
- health/alarm collection,
- relationship/dependency discovery,
- ticket/workflow-context collection,
- integration-health reporting.

A single internal OpsX component may have multiple external identities from different systems through `ExternalResourceMapping`.

Mock and real connectors must use the same core contract.

Initial production integrations remain read-only. Future outbound action connectors such as email, Teams, webhooks or approved ticket creation are a separate capability and do not grant remediation permission.

## Alternatives Considered

- Build each provider directly into application modules.
- Require all providers to use one transport such as REST.
- Store provider-specific resource identities and schemas directly in core domain tables.

## Rationale

The provider-neutral connector boundary allows OpsX to support different technologies while keeping assurance, persistence and UI logic stable. It also fits the project uncertainty: SOC Engineering can later identify the authoritative systems without forcing a platform redesign.

## Consequences

- A canonical domain/observation model and connector contract must be designed carefully.
- New providers still require connector-specific implementation and mapping work; “universal” does not mean zero work.
- Provider-specific details must not leak into core entities unless explicitly justified.
- Integration health and provenance must be preserved after normalization.
- Mock connectors become first-class development tools.

## Revisit When

Revisit if a future integration cannot reasonably fit the connector/capability model, or if large-scale streaming/event requirements justify a different integration runtime architecture.
