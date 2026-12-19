# ADR-0007: Log Pipeline Assurance as the First Reference Domain

**Status:** Accepted  
**Date:** 2026-09-27

## Context

SOC Engineering described a managed log-delivery chain involving customer sources, collectors, VPN/transport, SIEM/indexers, internal processing and operational errors. They highlighted license/ingestion issues, SIEM errors and hosts not reporting as important operational problems.

## Decision

The first concrete reference domain for OpsX will be end-to-end log-pipeline assurance:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing
```

The first implementation should prove assurance around:

- source/host reporting and freshness;
- collector health where observable;
- transport/VPN health where observable;
- SIEM/indexer health;
- ingestion/license/capacity conditions;
- operational error visibility with configurable noise filtering;
- guided read-only troubleshooting context.

This is a reference domain, not a hard-coded product limit. The core remains generic and reusable for other operational-assurance domains.

## Rationale

This gives OpsX a real, validated operational problem to solve first while preserving the organization-neutral architecture.

## Consequences

- Mock data and early tests should model this pipeline.
- Domain relationships must support pipeline stages and dependencies without becoming Splunk-specific or Beyon-specific.
- Error classification must be deterministic/configurable in the first implementation.
- Guided troubleshooting is read-only in the MVP; execution/remediation stays out of scope.

## Revisit When

Revisit when another operational domain becomes equally important or if real SOC data shows a materially different pipeline model.
