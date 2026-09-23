# OpsX Assurance Model

**Status:** Working authoritative assurance model for the MVP

## 1. Purpose

The assurance engine answers:

> Given an approved expected state and current trusted observations, what operational state should OpsX report, and why?

MVP assurance must be deterministic, explainable, configurable and testable.

---

## 2. Assurance Status

### Healthy

All required data for the check is sufficiently available/fresh and the observed condition is within accepted expectations.

### Warning

A known condition requires attention but has not crossed the configured Critical condition.

Examples may include:

- approaching a capacity limit,
- moderate degradation,
- partially missing expected coverage,
- source/metric near freshness threshold,
- provider Warning state.

### Critical

A known condition materially violates a required expectation.

Examples may include:

- required source outside configured Critical freshness,
- required component unavailable,
- package/capacity limit exceeded under the configured rule,
- trusted provider Critical alarm affecting the managed service.

### Unknown

OpsX cannot confidently determine the check's health because required evidence is missing, stale or unavailable.

Unknown is **not** a substitute for a known Critical/Warning result.

---

## 3. Data Confidence

Assurance status and data confidence are separate.

Working confidence states:

- **Complete** — required inputs are available and fresh.
- **Partial** — some relevant inputs are unavailable, but enough known information exists to report at least part of the assurance state.
- **Stale** — available data exceeds its accepted freshness.
- **Unavailable** — required source data cannot currently be obtained.

Example:

```text
Ingestion = Critical
Infrastructure = Unknown because AWS data is unavailable

Overall known assurance = Critical
Data confidence = Partial
```

---

## 4. Core Safety Rules

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

Integration health is evaluated separately from component/customer health.

---

## 5. Initial Customer-Level Aggregation

Working deterministic aggregation:

1. If any required known check is `Critical`, overall assurance is `Critical`.
2. Otherwise, if a required health area cannot be evaluated because required data is unavailable/stale, overall assurance is `Unknown`.
3. Otherwise, if one or more required checks are `Warning`, overall assurance is `Warning`.
4. If all required checks are `Healthy`, overall assurance is `Healthy`.

Data-confidence metadata must still expose partial/stale/unavailable inputs.

This aggregation may evolve only through an explicit documented decision.

---

## 6. Ingestion Assurance

Two rule families are anticipated.

### Capacity / Package

Compare actual usage with an approved package/service limit.

Example:

```text
Expected <= 20 GB/day
Actual = 31.8 GB/day
Result = Critical
Reason = Package allowance exceeded
```

Exact Warning/Critical tolerances are TBD.

### Behavioral

Compare current usage against a configured/historical expected pattern.

This should start with explainable statistics/configurable deviation logic if included. Advanced ML anomaly detection is not required for the MVP.

---

## 7. Source Assurance

Source assurance should evaluate individual expected sources where possible.

Inputs may include:

- expected source identity/type,
- required/optional flag,
- configured freshness threshold,
- last-event/last-seen timestamp,
- provider-reported status where available.

A universal timeout for all source types must not be assumed.

---

## 8. Infrastructure Assurance

Prefer existing trusted monitoring/provider health/alarm states where available, while retaining useful raw metrics.

Potential inputs:

- availability/state,
- CPU,
- memory,
- disk,
- provider alarm state.

OpsX rules should be configurable and only added where the source platform does not already provide a usable trusted condition.

Exact thresholds remain TBD.

---

## 9. Integration Health

An integration should expose operational state independent of customer health.

Useful fields include:

- integration identifier,
- last attempt,
- last successful collection,
- current connection/collection state,
- error category/message,
- freshness,
- affected data domains.

Adapter failure must drive affected checks toward Unknown/partial confidence, not false customer failure.

---

## 10. Assurance Result Explainability

An assurance result should be able to provide:

- customer/environment,
- component,
- check type,
- expected state/value,
- actual state/value,
- status,
- reason,
- rule identifier/version where applicable,
- observed time,
- evaluated time,
- freshness/confidence,
- source integration.

The final database representation is defined in `DATA_MODEL.md`.

---

## 11. Not in MVP Assurance Logic

- LLM-generated health states,
- opaque AI scoring,
- automatic root-cause conclusions,
- autonomous remediation,
- unexplainable weighted "health scores".

Any later intelligent/AI assistance should sit on top of authoritative deterministic observations/results unless explicitly redesigned.
