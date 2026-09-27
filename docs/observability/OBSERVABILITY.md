# OpsX Observability

**Status:** Working requirements  
**Last Updated:** 2026-09-27

OpsX must make its own failures visible so engineers can distinguish managed-service problems from OpsX collection/processing problems.

## Observe OpsX Itself

Track/log at minimum:

- API availability/errors;
- worker/scheduler health;
- connector collection attempts;
- connector success/failure;
- collection duration;
- normalization failures;
- operational-event parsing/classification failures;
- assurance evaluation failures;
- database connectivity;
- stale-data conditions.

## Integration Health

For each integration preserve:

- last attempt;
- last success;
- state/error category;
- affected data domain;
- freshness age.

Integration health is a product feature, not only an internal log.

## Freshness

Keep distinct where available:

```text
provider observed_at
OpsX received_at
assurance evaluated_at
```

Stale input must not appear current.

## Logging Principles

- structured where practical;
- correlate request/job/integration IDs;
- useful for connector/assurance troubleshooting;
- no secrets;
- conservative with customer/provider raw payloads.

## Candidate Metrics

- API latency/error rate;
- worker job success/failure;
- connector duration/failure count;
- observation/event count;
- normalization/classification errors;
- assurance evaluation count/errors;
- freshness lag;
- database query/errors.

Exact metrics backend is chosen by the organization deploying OpsX.

## Runtime Health

Backend should expose standard health/readiness endpoints once implementation starts.

Runtime readiness must never be confused with managed-service assurance state.
