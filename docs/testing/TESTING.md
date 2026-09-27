# OpsX Testing Strategy

**Status:** Working pre-implementation strategy  
**Last Updated:** 2026-09-27

## Highest-Risk Failure

False operational conclusions, especially false Healthy states.

## Unit Tests

Directly test:

- Healthy / Warning / Critical / Unknown;
- stale/missing data;
- source freshness / host not reporting;
- ingestion/license thresholds;
- collector/transport/SIEM health mapping;
- integration failure behavior;
- operational-event classification;
- known benign error -> IGNORE;
- actionable error -> Warning/Critical;
- dependency/impact traversal.

## Connector / Normalization Tests

Every connector should be testable without production systems.

Cover:

- successful collection;
- auth/permission failure;
- timeout;
- malformed response;
- partial/stale data;
- resource mapping;
- provider record -> canonical observation/event.

## Database Tests

Validate:

- PK/FK/unique/check constraints;
- typed observation correctness;
- dependency self/duplicate rules;
- baseline versioning;
- event classification persistence;
- latest/history queries;
- migrations.

## API Tests

Validate:

- canonical response shapes;
- filtering/pagination;
- assurance/confidence representation;
- operational-event classification;
- integration-health separation;
- no secret/provider-sensitive leakage.

## Frontend / E2E Scenarios

At minimum:

### A — Healthy Pipeline
All required stages/data are fresh -> Healthy.

### B — Host Not Reporting
Expected source exceeds freshness threshold -> Warning/Critical with reason and troubleshooting guide.

### C — License/Ingestion Issue
Configured limit exceeded -> Critical.

### D — SIEM Error
Normalized actionable SIEM/indexer error -> surfaced finding.

### E — Known Noise
Known benign operational error -> ignored/suppressed with explainable rule.

### F — Integration Failure
Required connector unavailable -> Unknown/reduced confidence, not Healthy.

### G — Shared Collector Failure
One unhealthy collector -> dependency query identifies affected services/environments.

## Docker Verification

Once implementation exists, CI/local verification should include container build and `docker compose` startup/health checks.

## Security Tests

Before real pilot use:

- auth/authz if configured;
- secret/log leakage;
- read-only connector permissions;
- input validation;
- dependency scanning.

## Commands

TBD until toolchains are initialized. Replace this section with exact repository commands once implementation starts.
