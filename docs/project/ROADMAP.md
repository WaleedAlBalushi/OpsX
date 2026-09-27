# OpsX Roadmap

**Status:** Working development sequence  
**Rule:** Move forward by exit criteria, not invented calendar dates.

## Phase 0 — Repository / Product Foundation

Completed foundation includes:

- source-of-truth repository/docs;
- initial architecture/ADRs;
- mock visual prototype;
- universal connector principle;
- self-hosted organization-neutral direction;
- first validated SOC Engineering reference domain.

## Phase 1 — Detailed Technical Design

### Goals

- finalize physical PostgreSQL schema;
- finalize connector contract and canonical observations;
- model the managed log-pipeline reference chain:
  - source/host,
  - collector,
  - transport/VPN,
  - SIEM/indexer,
  - internal processing/errors;
- model operational error classification/noise suppression;
- model read-only troubleshooting/runbook references;
- define API/frontend contracts required by the first build.

### Exit Criteria

- schema has keys/FKs/constraints/indexes;
- no vendor/company-specific assumptions leak into the core;
- first mock scenarios can be represented end-to-end;
- open organization-specific unknowns remain configurable/TBD.

## Phase 2 — Real Technical Foundation

### Goals

- initialize frontend/backend toolchains;
- create PostgreSQL dev environment;
- create API + worker entry points;
- implement connector/normalization contracts;
- implement mock connectors;
- introduce Dockerfiles and Docker Compose early;
- seed sample pipeline topology/data.

### Exit Criteria

```text
Mock Connector
    -> Normalize
    -> PostgreSQL
    -> API
```

works through the real architecture and the stack is runnable locally.

## Phase 3 — First Assurance Engine

Implement deterministic rules for:

- host/source freshness;
- ingestion/license/capacity;
- SIEM/indexer health;
- collector health where data exists;
- transport/VPN health where data exists;
- operational-error classification;
- integration/data health.

Exit when Healthy / Warning / Critical / Unknown and confidence behavior are directly tested.

## Phase 4 — Operational UI

Build:

- operations overview;
- environment/service detail;
- pipeline view;
- issue explanation;
- operational errors;
- integration health;
- history;
- guided troubleshooting/runbook context;
- dependency/impact view where relationships exist.

Exit when an engineer can investigate the sample scenarios without inspecting the database.

## Phase 5 — First Real Connectors

After approved access is known:

- build selected SIEM/indexer connector(s);
- build source/collector/monitoring connectors as applicable;
- validate ingestion/license data;
- replace mocks without redesigning core logic.

## Phase 6 — Validation / Hardening

- functional tests;
- connector failure tests;
- stale-data tests;
- security review;
- error/noise-rule validation;
- dependency/impact validation;
- Docker build/runtime validation;
- documentation reconciliation.

## Phase 7 — Self-Hosted Delivery / Handover

Target experience:

```bash
git clone <repo>
cd OpsX
cp .env.example .env
docker compose up -d
```

Deliver:

- frontend/API/worker/PostgreSQL stack;
- example/mock configuration;
- connector documentation;
- run/deployment documentation;
- tests;
- known limitations;
- clean repository.

## Later — Not Required for First Build

- additional connectors/providers;
- outbound notifications/workflows;
- email/Teams/webhooks;
- ticket creation;
- richer baseline drift;
- SLO-style objectives;
- advanced audit/connector SDK tooling;
- AI-assisted investigation only if useful and never as opaque MVP health decisions;
- controlled remediation only after separate approval/design.
