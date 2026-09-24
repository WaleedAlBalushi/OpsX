# 2026-09-24 — Prototype and Expanded Product Vision

## Summary

This session produced several meaningful outcomes:

1. A clickable mock-data-only frontend prototype was created under `prototype/` for proposal/demo use.
2. The product vision was expanded from customer-only operational assurance to include Beyon service-delivery infrastructure, dependency/impact awareness, responsibility/ownership, baseline drift direction, linked external workflow context and future approved notification workflows.
3. OpsX now has an explicit provider-neutral universal integration direction so different technologies can be added through connectors/adapters and normalization rather than redesigning the core platform.
4. Docker Compose is now the working local/demo/handover delivery target for the eventual frontend, API, worker and PostgreSQL runtime units, while actual Beyon production hosting remains TBD.

## Prototype

The static prototype demonstrates concepts such as:

- operations overview,
- customer/environment assurance,
- Healthy / Warning / Critical / Unknown states,
- data confidence,
- expected vs actual explanation,
- ingestion/source/infrastructure assurance,
- integration health,
- linked external tickets,
- recent history/activity.

The prototype uses synthetic data only and is not the production frontend architecture.

## Product Vision Expansion

The latest product picture now distinguishes:

- customer assurance,
- Beyon service-delivery infrastructure assurance,
- OpsX integration/data health.

The design direction also adds:

- managed-service representation,
- responsibility/ownership,
- explicit service/component dependencies,
- shared infrastructure across multiple customers,
- explainable impact/blast-radius queries,
- baseline drift as a future assurance capability,
- future notification/workflow automation using `Trigger -> Condition -> Approved Action`.

Current MVP boundaries remain intact:

- deterministic/explainable assurance,
- read-only production integrations,
- no autonomous remediation,
- no replacement of SIEM, cloud/infrastructure monitoring or ticketing platforms.

## Universal Integration Direction

A durable architecture decision was added:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

The working integration path is:

```text
External System
-> Connector / Adapter
-> External Resource Mapping
-> Normalization
-> Canonical OpsX Data
-> Assurance / Dependency / Impact
```

The connector model should be capability-based and should not assume all providers expose REST APIs. Potential approved integration mechanisms include APIs, cloud SDKs, read-only database access, polling, webhooks, controlled imports and future streaming/event mechanisms where justified.

Provider-specific identity remains outside the core component model through `ExternalResourceMapping`, and normalized observations retain source/provenance information.

The architecture decision is recorded in `docs/decisions/ADR-0005-universal-integration-layer.md`.

## Docker / Delivery Direction

The final local/demo/handover runtime should move toward:

```text
Docker Compose
├── frontend
├── api
├── worker
└── postgres
```

API and worker should use the same backend image/application with separate runtime commands.

Docker should be introduced during the technical-foundation phase rather than being left until the end of the internship. Actual production hosting/container runtime remains subject to Beyon requirements.

## Deferred / Future Ideas

Several useful enhancements were discussed but intentionally not made immediate implementation requirements, including:

- connector/schema versioning,
- a connector conformance/test kit,
- richer audit/change history,
- workflow dry-run mode,
- broader role/permission models,
- richer self-monitoring/evidence views,
- reliability/SLO-style objectives,
- outbound workflow connectors and safe automation.

These remain extension points and should not expand the first implementation unnecessarily.

## Documentation Updated

- `docs/project/PRODUCT_VISION.md`
- `docs/project/CURRENT_STATE.md`
- `docs/project/ROADMAP.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/integrations/README.md`
- `docs/deployment/DEPLOYMENT.md`
- `docs/decisions/README.md`
- `docs/decisions/ADR-0005-universal-integration-layer.md`
- this progress record

## Next Exact Task

Return to Phase 1 design work and design the detailed domain/PostgreSQL model together with the connector contract and canonical normalized observation model.

This should cover the original assurance entities plus `ManagedService`, responsibility/ownership, dependency relationships, external resource mappings, connector capabilities, observation provenance and an explainable strategy for impact/blast-radius queries.

Future workflow/notification configuration and other enhancement ideas should remain extensible but must not block the MVP model or introduce remediation capability.
