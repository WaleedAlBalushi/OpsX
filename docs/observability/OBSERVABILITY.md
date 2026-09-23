# OpsX Observability

**Status:** Working observability requirements.

OpsX is itself an assurance system. It must make its own failures visible so engineers can distinguish customer problems from OpsX data/processing problems.

## 1. Observe OpsX Itself

Monitor/log at minimum:

- API availability/errors,
- worker/scheduler health,
- collection attempts,
- integration success/failure,
- collection duration,
- normalization failures,
- assurance evaluation failures,
- database connectivity,
- stale-data conditions.

---

## 2. Integration Health

For each integration, preserve operational signals such as:

- last attempt,
- last success,
- current state,
- failure/error category,
- affected data domain,
- freshness age.

Integration-health information is a product feature, not just an internal log.

---

## 3. Data Freshness

Freshness must be measurable.

OpsX needs to distinguish:

```text
provider observed_at
OpsX received_at
assurance evaluated_at
```

where available.

Stale input must not silently appear current.

---

## 4. Logging Principles

Logs should be:

- structured where practical,
- correlated by request/job/integration where useful,
- useful for diagnosing collection/evaluation issues,
- free of secrets,
- conservative with customer-sensitive raw payloads.

---

## 5. Metrics

Candidate internal metrics once implementation exists:

- API request/error latency/rate,
- worker job success/failure,
- integration collection duration,
- observation count,
- normalization error count,
- assurance evaluation count/error,
- data freshness lag,
- database query/error metrics.

Exact metrics backend is TBD with Beyon.

---

## 6. Alerts

Do not create an uncontrolled alerting system before deployment requirements are known.

At minimum, OpsX operators should eventually know when:

- worker stops collecting,
- required integration repeatedly fails,
- database/API is unavailable,
- data becomes systematically stale.

Notification platform/ownership is TBD.

---

## 7. Health Endpoints

Backend deployment will likely need standard runtime health/readiness endpoints.

Exact contract depends on the selected deployment platform.

Do not conflate runtime readiness with customer assurance state.

---

## 8. Open Questions

- Beyon logging/metrics platform,
- retention,
- alert routing,
- operational owner for OpsX,
- required SLO/SLA if any.
