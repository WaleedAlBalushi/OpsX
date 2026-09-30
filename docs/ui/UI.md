# OpsX UI / Information Architecture

**Status:** Working MVP UI plan  
**Last Updated:** 2026-09-30

## Primary User

SOC / Security Engineer.

The UI should optimize for fast operational understanding and troubleshooting.

## Core User Journey

```text
Open OpsX
-> see service/pipeline health
-> identify Critical / Warning / Unknown
-> open finding/component
-> see expected vs actual
-> see where in the pipeline the issue is
-> see related operational errors/dependencies
-> follow read-only troubleshooting guidance
-> move to existing tools for remediation if needed
```

## Core Views

### 1. Operations Overview

Show:

- Healthy / Warning / Critical / Unknown counts;
- priority findings;
- integration/data health;
- recent changes;
- sample pipeline/service health.

### 2. Environment / Service Detail

Show:

- expected baseline;
- source/host reporting;
- ingestion/license;
- collector health;
- transport/VPN health;
- SIEM/indexer health;
- operational errors;
- history;
- dependencies/impact where known.

### 3. Pipeline View

Primary first-domain visualization:

```text
Sources
  ↓
Collector
  ↓
Transport / VPN
  ↓
SIEM / Indexer
  ↓
Processing
```

Each stage should show assurance state and data confidence.

### 4. Assurance / Issue Detail

Show:

- component / pipeline stage;
- expected state;
- actual state;
- status;
- reason;
- observed/evaluated time;
- freshness/confidence;
- source integration;
- related errors;
- known dependencies/impact.

### 5. Operational Errors

Show actionable normalized errors while allowing deterministic suppression of known noise.

Useful columns:

- time;
- source/component;
- pipeline stage;
- external error code;
- classification;
- message;
- rule/reason.

### 6. Integration Health

Show connector status, last attempt, last success, freshness and affected data domains.

### 7. Guided Troubleshooting

For a finding such as `SOURCE_NOT_REPORTING`, show ordered read-only checks:

```text
1. Check last event
2. Check collector
3. Check transport/VPN
4. Check SIEM/indexer
5. Review related operational errors
6. Open approved runbook/command reference
```

Do not provide remediation buttons in the MVP.

### 8. Dependency / Impact View

Show explicit known relationships and affected services/environments without claiming unsupported root cause.

## Status Presentation

Statuses:

- Healthy
- Warning
- Critical
- Unknown

Data confidence:

- Complete
- Partial
- Stale
- Unavailable

Do not rely on color alone.

## Prototype

The old `prototype/` was removed on 2026-09-30 at the project owner's request because its design did not represent the intended OpsX idea. Do not reuse it as the frontend design starting point.

Next: agree on the screens and layout around customer/service pipelines, expected vs actual, evidence, confidence, potential impact and read-only troubleshooting before coding. The views above are a working plan, not an approved final layout.

## Future UI — Not First Build

- workflow builder;
- outbound notifications;
- ticket creation;
- remediation controls;
- AI chat/root-cause decisions;
- customer self-service/SaaS tenancy.

## Framework

Working production frontend: React + Vite + TypeScript.
