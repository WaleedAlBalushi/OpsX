# OpsX Assurance Model

**Status:** Implemented MVP assurance model  
**Last Updated:** 2026-09-29

## Purpose

The assurance engine answers:

> Given an approved expected state and currently available evidence, what operational state should OpsX report, and why?

The MVP assurance engine is deterministic, explainable, configurable and directly testable.

## Assurance States

### HEALTHY

Required evidence is sufficiently available and the observed condition is within expectation.

### WARNING

A known degraded or near-limit condition needs attention but has not crossed the Critical condition.

### CRITICAL

A known condition materially violates a required expectation.

### UNKNOWN

OpsX cannot confidently determine health because required evidence is unavailable or insufficient.

Unknown is never treated as Healthy.

## Confidence

Status and confidence are separate concepts.

Current confidence vocabulary:

```text
COMPLETE
PARTIAL
STALE
UNAVAILABLE
```

Examples:

```text
Status: CRITICAL
Confidence: COMPLETE
```

or:

```text
Status: UNKNOWN
Confidence: UNAVAILABLE
```

## Core Safety Rules

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

These rules are central to the product.

## Implemented Checks

### SOURCE_FRESHNESS

Purpose: determine whether an expected log source is still reporting within its configured freshness threshold.

Inputs:

- expected managed component;
- metric key, currently `last_event_at`;
- `max_age_minutes` baseline configuration;
- latest timestamp observation;
- integration health when the component is externally mapped.

Behavior:

```text
integration unavailable -> UNKNOWN / UNAVAILABLE
no observation          -> UNKNOWN / UNAVAILABLE
age > threshold         -> CRITICAL / COMPLETE
age <= threshold        -> HEALTHY / COMPLETE
```

Current demo examples:

```text
SERVER-04      -> HEALTHY
SERVER-STALE   -> CRITICAL
SERVER-NODATA  -> UNKNOWN
```

### INGESTION_USAGE

Purpose: compare observed daily ingestion against an approved service/package limit.

Current configuration example:

```json
{
  "limit_gb_per_day": 20,
  "warning_percent": 80
}
```

Current behavior:

```text
no observation          -> UNKNOWN
integration unavailable -> UNKNOWN
usage > 100%            -> CRITICAL
usage >= warning%       -> WARNING
otherwise               -> HEALTHY
```

Current demo observation:

```text
18 GB/day of 20 GB/day = 90% -> WARNING
```

This check is service-scoped, so a result may have no single component.

### COMPONENT_HEALTH

Purpose: normalize component operational-state telemetry.

Current state mapping:

```text
UP        -> HEALTHY / COMPLETE
DEGRADED  -> WARNING / COMPLETE
DOWN      -> CRITICAL / COMPLETE
missing   -> UNKNOWN / UNAVAILABLE
other     -> UNKNOWN / PARTIAL
```

Current demo examples:

```text
COLLECTOR-01 -> HEALTHY
VPN-01       -> WARNING
```

## Integration Health

Integration health is stored separately from service/component assurance.

A connector failure should cause affected checks to become Unknown/reduced confidence, not automatically claim the customer system is down.

The current MVP records connector-cycle health primarily under `COLLECT_OBSERVATIONS`. More granular per-capability health is a later enhancement.

## Operational Event Classification

Operational events use a separate deterministic classification model:

```text
IGNORE
INFO
WARNING
CRITICAL
```

Current mock examples:

```text
KNOWN_NOISE       -> IGNORE
INDEXING_FAILURE  -> CRITICAL
NORMAL_EVENT      -> INFO
```

This is intentionally explainable and rule-driven.

## Evidence and Explainability

Assurance results persist context including:

- customer/environment/service/component scope;
- rule/check type;
- status;
- confidence;
- expected snapshot;
- actual snapshot;
- reason;
- observed/evaluated timestamps;
- links to supporting observations where available.

The API also exposes a finding key and troubleshooting path.

## Dependency / Impact

Dependency traversal does not create a new health state by itself. It answers which known components depend on a selected component.

The algorithm is:

- transitive;
- duplicate-safe;
- cycle-safe;
- self-dependency-safe.

Impact means potentially affected according to known topology, not proven outage or root cause.

## Current Limitations

The MVP does not yet add age/freshness handling to every numeric/text observation type. Source freshness already evaluates event age directly; ingestion/component-health observation-age policies are later hardening work.

## Explicitly Not Part of MVP Assurance

- LLM-generated health states;
- opaque scores;
- automatic root-cause claims;
- autonomous remediation;
- unexplainable anomaly decisions.
