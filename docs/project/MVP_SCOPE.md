# OpsX MVP Scope

**Status:** Working scope  
**Primary user:** SOC / Security Engineer

## MVP Goal

Prove that OpsX can provide one reliable operational view of a managed log-delivery pipeline, detect meaningful problems, explain where they occur, and preserve enough context for faster troubleshooting.

The first reference pipeline is:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing
```

The MVP proves the assurance model and universal connector architecture. It does not need to support every technology.

## In Scope

### 1. Overview

- Show selected environments/services.
- Show Healthy / Warning / Critical / Unknown.
- Surface active operational findings.

### 2. Source / Host Reporting

- Expected source inventory where available.
- Reporting state.
- Last-seen / last-event time.
- Configurable freshness thresholds.
- Host/source not-reporting findings.

### 3. Ingestion / License Assurance

- Actual ingestion where available.
- Capacity/license expectation.
- Configurable Warning/Critical rules.
- Missing/near-zero ingestion when a usable expectation exists.

### 4. Collector / Pipeline Health

- Collector/component health where observable.
- Pipeline dependency representation.
- Shared-component impact where explicit relationships are known.

### 5. Transport / VPN Health

- Represent transport/VPN as a pipeline stage.
- Consume health/availability information where an approved source exists.
- If no trusted data exists, show Unknown rather than inventing health.

### 6. SIEM / Indexer Health

- Consume operational SIEM/indexer health/errors through a connector.
- Keep implementation vendor-neutral; Splunk/Sentinel are examples, not hard-coded assumptions.

### 7. Operational Error Assurance

- Collect relevant operational errors.
- Normalize error records.
- Classify known errors deterministically/configurably.
- Support known-noise suppression / ignore rules.
- Surface Warning/Critical errors that need engineering attention.

### 8. Explainable Issue Visibility

Each non-Healthy finding should provide where applicable:

- environment/service/component;
- pipeline stage;
- check type;
- expected state;
- actual state;
- assurance status;
- reason;
- observed/evaluated time;
- freshness/confidence;
- source integration;
- known dependencies/impact.

### 9. Guided Troubleshooting Context

Provide read-only guidance such as:

```text
Host not reporting
  -> check last event
  -> check collector
  -> check transport/VPN
  -> check SIEM/indexer
  -> review related operational errors
  -> show approved runbook/command references
```

The MVP does not execute commands or remediation.

### 10. Integration / Data Health

- Track connection/collection failures.
- Track last success and freshness.
- Keep integration health separate from customer/component health.

### 11. Recent History

- Preserve observations and assurance results needed to answer when a condition changed and why.

### 12. Universal Mock-First Connectors

- Mock and real connectors use the same contract.
- Core logic consumes canonical OpsX data, not provider-specific schemas.

### 13. Self-Hosted Delivery

- Docker Compose is the local/demo/self-hosted target.
- One deployment represents one organization initially.

## Assurance States

- **Healthy** — required checks are available and within expected limits.
- **Warning** — degraded, stale, approaching a limit or needs attention.
- **Critical** — significant operational failure/violation.
- **Unknown** — required evidence is unavailable or too stale to determine health.

Data confidence remains separate from assurance status.

## Out of Scope for Initial MVP

- autonomous remediation;
- production configuration changes;
- running troubleshooting commands from OpsX;
- full workflow builder;
- full ticket management;
- AI health/root-cause decisions;
- advanced anomaly detection;
- every SIEM/cloud/vendor connector;
- hosted multi-tenant SaaS;
- microservices/Kubernetes without a real requirement.

## MVP Success Criteria

A user can:

1. open OpsX and see the health of a sample managed log pipeline;
2. identify a host/source not reporting;
3. identify an ingestion/license issue;
4. see SIEM/indexer or operational-error findings;
5. distinguish pipeline problems from OpsX integration-data problems;
6. understand which stage/component is affected;
7. follow guided read-only troubleshooting context;
8. replace mock data with a real connector later without redesigning the core.
