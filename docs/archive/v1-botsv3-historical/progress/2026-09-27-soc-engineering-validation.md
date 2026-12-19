# 2026-09-27 — SOC Engineering Validation and Product Refocus

## Summary

A direct SOC Engineering meeting provided the first concrete operational workflow for OpsX and confirmed strong value in the project direction.

The project was also formally generalized into a self-hosted, organization-neutral platform so the core can be reused outside one company.

## Confirmed Operational Chain

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Filtering
```

Examples discussed for sources include Linux/Windows hosts, routers, switches, network devices and cloud services such as AWS, Microsoft 365 and Azure.

## Confirmed Problems

SOC Engineering specifically highlighted:

- license / ingestion issues;
- SIEM errors;
- host/source not reporting;
- operational errors where actionable signals must be separated from ignorable noise.

## Product Changes

OpsX now treats managed log-pipeline assurance as the first concrete reference domain while keeping the core provider-neutral.

The MVP direction now includes:

- source/host freshness;
- ingestion/license assurance;
- collector/transport/SIEM health where observable;
- operational-event normalization and deterministic error classification;
- known-noise suppression;
- guided read-only troubleshooting/runbook context;
- dependency/impact where explicit relationships exist.

## Platform Direction

OpsX is now formally:

> a self-hosted, organization-neutral operational-assurance platform.

Beyon Cyber remains the first reference use case, but the architecture must support any organization cloning and running its own instance with local connectors/configuration.

Docker Compose remains the local/demo/self-hosted delivery target.

## Decisions Added

- ADR-0006 — self-hosted organization-neutral platform.
- ADR-0007 — log-pipeline assurance as the first reference domain.

## Major Documentation Updated

- `README.md`
- `AGENTS.md`
- `docs/project/PRODUCT_VISION.md`
- `docs/project/MVP_SCOPE.md`
- `docs/project/CURRENT_STATE.md`
- `docs/project/ROADMAP.md`
- `docs/project/OPEN_QUESTIONS.md`
- `docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/architecture/FOUNDATION_MODEL.md`
- `docs/architecture/DATA_MODEL.md`
- `docs/architecture/DATA_FLOW.md`
- `docs/integrations/README.md`
- `docs/ui/UI.md`
- `docs/api/API.md`
- `docs/testing/TESTING.md`
- `docs/security/SECURITY.md`
- `docs/observability/OBSERVABILITY.md`
- `docs/deployment/DEPLOYMENT.md`

## Next Exact Task

Finalize the physical PostgreSQL schema for the updated foundation, then initialize the real backend/database project and first mock log-pipeline connectors.
