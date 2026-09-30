# OpsX UI / Information Architecture

**Status:** Working operational frontend implemented  
**Last Updated:** 2026-09-30

## Primary User

SOC / Security Engineer.

Secondary audience for the proposed management extension: approver / SOC management.

The UI is optimized for fast operational understanding, investigation and explainable assurance.

## Core Engineer Journey

```text
Open OpsX
-> see overall assurance state
-> identify Critical / Warning / Unknown
-> inspect service/pipeline health
-> open active issue
-> jump to exact service/component
-> see expected vs actual
-> see related operational events
-> see potential dependency impact
-> follow troubleshooting guidance
-> move to existing operational tools for remediation if needed
```

## Implemented Dashboard

### 1. Operations Overview

The overview currently shows:

- customer/environment/component/integration counts;
- Healthy / Warning / Critical / Unknown assurance cards;
- operational-health distribution;
- pipeline-stage overview;
- ingestion/license capacity gauge;
- integration-health summary.

### 2. Active Issues

The Active Issues queue prioritizes non-healthy findings and shows:

- issue title/type;
- target component/service;
- status;
- pipeline stage;
- reason;
- expected evidence;
- actual evidence;
- related operational event where available;
- potential dependency impact;
- customer/environment/service context;
- `Investigate` action.

Known-noise operational events are excluded from the default issue queue.

### 3. Recent Operational Activity

The timeline combines recent non-healthy assurance evaluations and operational events.

It is a recent-evidence view, not a full historical audit trail.

### 4. Customer Services

Service cards summarize the latest findings for each customer/environment/service scope and open the service investigation view.

### 5. Service Investigation

Current service detail includes:

- pipeline topology grouped by stage;
- SOURCE;
- COLLECTOR;
- TRANSPORT;
- SIEM;
- PROCESSING;
- selected component state;
- current findings;
- expected vs actual evidence;
- related operational events;
- potential dependent components;
- troubleshooting guidance;
- service-level findings such as ingestion usage.

Current demo topology:

```text
Sources -> COLLECTOR-01 -> VPN-01 -> SIEM-01 -> PROCESSOR-01
```

### 6. Ingestion / License Gauge

The dashboard visualizes service-level ingestion/package usage.

Current mock example:

```text
18 GB/day / 20 GB/day
90% utilization
WARNING threshold reached
```

The UI explicitly treats this as capacity assurance; approaching a limit does not mean ingestion has stopped.

### 7. Integration Health

Integration health remains separate from customer/component health.

A failed integration means OpsX cannot fully trust or refresh that data source. It does not automatically mean the managed component itself is down.

## Status Presentation

Assurance states:

- Healthy
- Warning
- Critical
- Unknown

Confidence states:

- Complete
- Partial
- Stale
- Unavailable

Do not rely on color alone.

## Change Approval Prototype

The top navigation now includes a **Change Approval** button for the proposed management workflow.

Flow:

```text
Step 1: Change Request
Step 2: Impact Review
Step 3: Approval Decision
```

### Step 1 — Change Request

Captures:

- change title;
- owner/team;
- target component;
- planned start/end;
- expected impact.

### Step 2 — Impact Review

Uses the existing OpsX impact API and current findings to show:

- selected target;
- potential dependent components;
- affected customers/services represented by current findings;
- current operational conditions;
- existing non-healthy states.

### Step 3 — Approval Decision

Prototype options:

```text
Approve
Reject
Request Changes
```

Current limitation: decisions are stored only in React state for the active demo session. No database persistence or authenticated approver identity exists yet.

## Product Safety Rules Reflected in UI

- No data must not look Healthy.
- Integration failure must not be presented as customer-component failure.
- Known Critical findings remain visible even if other data is Unknown.
- Dependency impact is labeled as potential modeled exposure, not proven outage/root cause.
- Change context must not suppress or downgrade operational findings.

## Framework

```text
React
Vite
TypeScript
```

The frontend consumes the canonical OpsX API and does not query PostgreSQL directly.

## Next UI Work

Before pilot use:

- authentication/session UI;
- role-aware management actions;
- persisted Change Approval views if accepted;
- pagination/filtering for larger environments;
- production frontend packaging/deployment;
- frontend automated/E2E tests;
- accessibility and browser testing.
