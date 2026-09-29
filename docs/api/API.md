# OpsX API

**Status:** Implemented backend MVP API  
**Last Updated:** 2026-09-29

## Purpose

Expose canonical OpsX operational-assurance data to the frontend without leaking provider-specific schemas or credentials.

The API currently serves read-only operational views. It does not execute remediation or change external systems.

## Base Runtime

Local Docker/API target:

```text
http://localhost:3000
```

## Implemented Routes

### `GET /health`

Simple application-health endpoint.

Example:

```json
{
  "service": "opsx-api",
  "status": "ok"
}
```

### `GET /overview`

Returns high-level counts and latest assurance-state totals.

Shape:

```json
{
  "customers": 1,
  "environments": 1,
  "components": 5,
  "integrations": 1,
  "assurance": {
    "healthy": 2,
    "warning": 2,
    "critical": 1,
    "unknown": 1
  }
}
```

Counts are derived from current persisted data. Assurance totals use the latest result per scoped check.

### `GET /assurance`

Returns latest assurance results grouped by customer/environment/service/component/check type.

Important fields:

```text
id
customer
environment
service
component
checkType
findingKey
status
confidence
reason
troubleshooting
evaluatedAt
```

Current check types:

```text
SOURCE_FRESHNESS
INGESTION_USAGE
COMPONENT_HEALTH
```

Current assurance states:

```text
HEALTHY
WARNING
CRITICAL
UNKNOWN
```

Current confidence states used by implemented rules include:

```text
COMPLETE
PARTIAL
STALE
UNAVAILABLE
```

The customer is resolved from the assurance result or its environment context so frontend results retain organization context even when `customer_id` is not written directly by an evaluator.

### `GET /operational-events`

Returns recent normalized operational events.

Fields include:

```text
id
integration
eventType
externalCode
message
classification
reason
component
impact
observedAt
```

`component` is present when the external event resource can be mapped to a canonical OpsX component.

`impact` is a URL such as:

```text
/impact/<managed-component-id>
```

Current deterministic event classifications:

```text
IGNORE
INFO
WARNING
CRITICAL
```

Example mock behavior:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL
NORMAL_EVENT      -> INFO
```

### `GET /integration-health`

Returns connector/integration collection health.

The MVP stores collection health separately from component/customer assurance so a connector failure does not automatically mean the managed service itself is down.

Current implementation records the connector cycle primarily under the `COLLECT_OBSERVATIONS` capability. More granular per-capability health is a later improvement.

### `GET /impact/:componentId`

Returns the selected source component and components that depend on it through active explicit dependency relationships.

The route validates UUID input.

Invalid UUID:

```text
400 Bad Request
```

Unknown valid component UUID:

```text
404 Not Found
```

Impact semantics:

> Dependent means potentially affected by this component according to known topology. It does not mean OpsX independently proved those dependents are down.

Traversal is cycle-safe and avoids self/duplicate output.

### `GET /troubleshooting/:findingKey`

Returns a read-only troubleshooting guide and ordered steps for a finding type.

Current finding keys with seeded guides:

```text
SOURCE_NOT_REPORTING
INGESTION_LIMIT
COMPONENT_OPERATIONAL_HEALTH
```

Unknown key:

```text
404 Not Found
```

OpsX only returns guidance. It does not execute the troubleshooting steps.

## Example Assurance Response

```json
{
  "customer": "Example Customer",
  "environment": "Production",
  "service": "Managed Log Delivery",
  "component": "SERVER-STALE",
  "checkType": "SOURCE_FRESHNESS",
  "findingKey": "SOURCE_NOT_REPORTING",
  "status": "CRITICAL",
  "confidence": "COMPLETE",
  "reason": "Source exceeded freshness threshold.",
  "troubleshooting": "/troubleshooting/SOURCE_NOT_REPORTING"
}
```

Service-scoped checks such as ingestion usage may have `component: null` because the check applies to the managed service rather than one component.

## API Design Principles

- domain-oriented rather than provider-oriented;
- canonical normalized responses;
- read-only MVP behavior;
- explicit assurance status and confidence;
- no credentials/secrets in responses;
- provider payloads remain behind connector/normalization boundaries;
- deterministic error handling for validated routes;
- one-organization-per-deployment assumption for the initial product.

## Current Limitations / Later Enhancements

Not required for the current backend MVP:

- pagination and advanced filtering for large histories;
- OpenAPI/Swagger generation;
- authentication/authorization;
- write/configuration APIs;
- full history endpoints;
- outbound notifications/actions;
- vendor-specific connector endpoints.

These should be introduced only when frontend or deployment requirements justify them.
