# OpsX Testing Strategy and Current Coverage

**Status:** Backend automated suite implemented; frontend build verification implemented; frontend E2E testing later  
**Last Updated:** 2026-09-30

## Current Result

The backend suite contains **30 automated tests** across six test files.

Run:

```bash
cd backend
npm test
```

Or through the root management script:

```bash
./opsx.sh test
```

That command runs:

```text
frontend build
backend build
backend tests
```

## Backend Unit Coverage

### Source Freshness

- fresh source -> Healthy;
- stale source -> Critical;
- missing observation -> Unknown;
- integration unavailable -> Unknown.

### Ingestion Usage

- below threshold -> Healthy;
- warning threshold reached -> Warning;
- limit exceeded -> Critical;
- missing observation -> Unknown;
- integration unavailable -> Unknown.

### Component Health

- UP -> Healthy;
- DEGRADED -> Warning;
- DOWN -> Critical;
- missing state -> Unknown;
- integration unavailable -> Unknown.

### Operational Events

- known noise -> Ignore;
- indexing failure -> Critical;
- unmatched normal event -> Info.

### Dependency Impact

- direct impact;
- transitive impact;
- no dependent impact;
- duplicate protection;
- circular dependency safety;
- self-dependency safety.

## Backend Integration Tests

The integration suite exercises the Nest application against PostgreSQL-backed behavior.

Coverage includes:

- `/health`;
- `/assurance` persisted results;
- troubleshooting retrieval;
- troubleshooting 404;
- invalid impact UUID -> 400;
- dependency-impact traversal;
- operational-event context and impact link.

The mapped event assertion now expects:

```text
INDEXING_FAILURE -> SIEM-01 -> CRITICAL
```

This replaced the older COLLECTOR-01 mapping after the demo model was expanded to include an explicit SIEM stage.

## Frontend Build Verification

Production frontend verification:

```bash
cd frontend
npm run build
```

This runs:

```text
tsc --noEmit
vite build
```

The current dashboard, issue center, activity timeline, ingestion gauge, service investigation flow and Change Approval prototype have passed TypeScript/Vite build validation in the working demo flow.

## Manual End-to-End Demo Verification

Recommended pre-demo checks:

1. Start OpsX.
2. Confirm `/health` returns OK.
3. Confirm dashboard loads.
4. Confirm summary counts render.
5. Confirm ingestion gauge renders 18/20 GB/day warning scenario.
6. Confirm Active Issues includes stale/no-data/VPN/SIEM/ingestion findings.
7. Confirm `Investigate` opens the selected service/component.
8. Confirm topology includes Source -> Collector -> Transport -> SIEM -> Processing.
9. Confirm SIEM-01 shows Critical / DOWN with indexing-failure context.
10. Confirm impact output is labeled potential dependency impact.
11. Confirm Change Approval opens and can progress through Request -> Impact Review -> Decision.

## Docker Verification

Expected backend runtime:

```text
postgres   Up (healthy)
migrate    Exited (0)
api        Up
worker     Up
```

Check through:

```bash
./opsx.sh status
```

or manually:

```bash
docker compose ps -a
curl http://localhost:3000/health
```

## Important Safety Behavior to Preserve

The highest-risk class of failure is a false Healthy conclusion.

Core rules under test/design review:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
KNOWN CRITICAL MUST NOT BE HIDDEN BY UNKNOWN DATA ELSEWHERE
```

## Change Approval Testing Boundary

The current Change Approval feature is frontend-only demo state.

Current validation is therefore limited to:

- component selection;
- impact API call;
- current-assurance display;
- workflow navigation;
- decision-state rendering.

Not yet testable as production behavior because there is no backend persistence/RBAC/audit model yet.

## Recommended Next Testing Work

- frontend component tests;
- Playwright/Cypress-style E2E coverage;
- isolated test database/container per run;
- CI workflow for build/tests/container build;
- migration-from-empty-database CI test;
- real connector timeout/auth/malformed-response tests;
- authentication/authorization tests;
- Change Approval backend tests if that feature is accepted;
- security/dependency scanning;
- production deployment smoke test.
