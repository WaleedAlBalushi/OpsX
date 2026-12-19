# OpsX Testing Strategy and Current Coverage

**Status:** Implemented backend MVP tests  
**Last Updated:** 2026-09-29

## Current Result

The backend test suite currently has **30 passing automated tests**.

Run:

```bash
cd backend
npm test
```

Current suite covers six test files:

- source freshness logic;
- ingestion usage logic;
- component health logic;
- operational-event classification logic;
- dependency-impact logic;
- backend integration/API tests.

## Unit Logic Coverage

### Source Freshness

Covers:

- fresh source -> Healthy;
- stale source -> Critical;
- missing observation -> Unknown;
- integration unavailable -> Unknown.

### Ingestion Usage

Covers:

- below warning threshold -> Healthy;
- warning threshold reached -> Warning;
- limit exceeded -> Critical;
- missing observation -> Unknown;
- integration unavailable -> Unknown.

### Component Health

Covers:

- UP -> Healthy;
- DEGRADED -> Warning;
- DOWN -> Critical;
- missing state -> Unknown;
- integration unavailable -> Unknown.

### Operational Events

Covers:

- known noise -> Ignore;
- indexing failure -> Critical;
- unmatched normal event -> Info.

### Dependency Impact

Covers:

- direct dependency impact;
- transitive dependency impact;
- no downstream impact;
- no duplicate output;
- circular dependency safety;
- self-dependency safety.

## Backend Integration Tests

The integration suite creates a Nest application and exercises real PostgreSQL-backed behavior.

Current coverage includes:

- `/health` returns application health;
- `/assurance` returns persisted assurance data;
- troubleshooting guide retrieval;
- unknown troubleshooting guide -> 404;
- invalid impact UUID -> 400;
- real dependency-impact traversal using seeded database relationships;
- mapped operational event context including component and impact link.

## Why This Matters

The backend is not only tested as isolated pure functions. The integration tests prove that:

```text
Nest API
  + repositories
  + PostgreSQL
  + seeded canonical data
  + dependency/guide/event queries
```

work together.

## Docker Verification

The backend was also manually verified through Docker Compose with:

```text
postgres healthy
migrate exited 0
api up on port 3000
worker up
```

Verified API behavior includes:

```text
GET /health
GET /overview
GET /assurance
```

Verified assurance results include customer/environment/service context and all four MVP states across the sample scenarios.

## Fresh-Database Verification

A clean Docker volume exposed an important seed-order dependency: `Mock Integration` must exist before resource-mapping and integration-linked observation seeds run.

A dedicated `mock-integration.sql` seed was added and the recommended seed order is now documented.

## Highest-Risk Failure

The most important failure to prevent is a false Healthy operational conclusion.

Core behavior therefore remains:

```text
NO DATA != HEALTHY
```

## Still Recommended Later

The following are useful later, but are not backend-MVP blockers:

- dedicated isolated test database/container per test run;
- CI workflow for build + tests + container build;
- migration tests from empty database in CI;
- connector timeout/auth/malformed-response tests for each real connector;
- observation-age tests for ingestion/component-health once stale policies are added;
- authentication/authorization tests before production rollout;
- security/dependency scanning;
- frontend E2E tests.

## Build Verification

Production TypeScript compilation:

```bash
npm run build
```

Production build excludes `*.test.ts` and `*.spec.ts` files from compiled runtime output.
