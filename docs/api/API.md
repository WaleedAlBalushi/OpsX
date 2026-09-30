# OpsX API

**Status:** Implemented MVP API  
**Last Updated:** 2026-09-30

## Purpose

Expose canonical OpsX operational-assurance data to the frontend without leaking provider-specific schemas or credentials.

The current API is read-oriented. It does not execute remediation, modify production systems, or persist Change Approval decisions yet.

## Base Runtime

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

Returns high-level inventory counts and latest assurance totals.

Shape:

```json
{
  "customers": 1,
  "environments": 1,
  "components": 7,
  "integrations": 1,
  "assurance": {
    "healthy": 3,
    "warning": 2,
    "critical": 2,
    "unknown": 1
  }
}
```

Exact counts depend on current persisted demo data.

### `GET /assurance`

Returns latest assurance results with customer/environment/service/component context.

Important fields:

```text
id
customerId
environmentId
serviceId
componentId
customer
environment
service
component
pipelineStage
checkType
findingKey
status
confidence
expected
actual
reason
troubleshooting
observedAt
evaluatedAt
```

Current check types:

```text
SOURCE_FRESHNESS
INGESTION_USAGE
COMPONENT_HEALTH
```

Assurance states:

```text
HEALTHY
WARNING
CRITICAL
UNKNOWN
```

Confidence values used by current rules include:

```text
COMPLETE
PARTIAL
STALE
UNAVAILABLE
```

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

Current deterministic examples:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL -> SIEM-01
NORMAL_EVENT      -> INFO
```

When an event maps to a managed component, `impact` can point to `/impact/<component-id>`.

### `GET /integration-health`

Returns connector collection health.

Integration health is deliberately separated from component health. A failed connector does not prove that the external component is down.

### `GET /impact/:componentId`

Returns the selected component plus transitive components that depend on it through active explicit dependency relationships.

Input behavior:

```text
invalid UUID -> 400
unknown valid UUID -> 404
```

Semantics:

> A returned dependent is potentially affected according to modeled topology. This is not root-cause proof or confirmation that the dependent is down.

Traversal is cycle-safe and avoids duplicate/self output.

### `GET /troubleshooting/:findingKey`

Returns read-only troubleshooting guidance and ordered investigation steps.

Seeded finding keys include:

```text
SOURCE_NOT_REPORTING
INGESTION_LIMIT
COMPONENT_OPERATIONAL_HEALTH
```

Unknown key -> `404`.

OpsX returns guidance only; it does not execute steps.

### `GET /topology/:environmentId/:serviceId`

Returns a service-scoped topology for the frontend investigation view.

The response includes managed components represented by the active baseline/service model together with explicit dependency edges.

The frontend uses this route to render the operational pipeline by stage:

```text
SOURCE
COLLECTOR
TRANSPORT
SIEM
PROCESSING
```

Dependencies follow the OpsX relationship direction:

```text
dependent component -> dependency component
```

The topology endpoint is descriptive. It does not independently assign health; assurance results are loaded separately through `/assurance`.

## Current Demo Mapping

Current representative chain:

```text
SERVER-04 / SERVER-STALE / SERVER-NODATA
    -> COLLECTOR-01
    -> VPN-01
    -> SIEM-01
    -> PROCESSOR-01
```

Current mapped SIEM event:

```text
INDEXING_FAILURE -> SIEM-01
```

## Change Approval API Boundary

The frontend Change Approval prototype currently reuses:

```text
GET /assurance
GET /impact/:componentId
```

No Change Approval write/read backend endpoints exist yet.

If the workflow is approved into product scope, future APIs may cover:

- change creation;
- submission for approval;
- approval/rejection/requested-changes decisions;
- approval history/audit;
- linked targets/customers/services/components.

Those APIs must not be added until persistence, ownership, authentication/RBAC and audit requirements are confirmed.

## API Design Principles

- domain-oriented rather than provider-oriented;
- canonical normalized responses;
- explicit status and confidence;
- no secrets/credentials in responses;
- provider payloads stay behind connector/normalization boundaries;
- dependency impact is explainable and bounded by known relationships;
- one-organization-per-deployment assumption for the initial product;
- deterministic operational decisions.

## Later Enhancements

- pagination/filtering for larger histories;
- OpenAPI/Swagger generation;
- authentication/authorization;
- persisted Change Approval APIs if approved;
- outbound notifications/actions;
- real vendor-specific connector endpoints only where required.
