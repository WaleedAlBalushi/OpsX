# OpsX Roadmap

**Status:** Working development sequence  
**Rule:** Move forward by exit criteria, not by calendar dates invented in advance.

## Phase 0 — Repository and Context Foundation

### Goals

- Git repository is the source of truth.
- README and AGENTS instructions exist.
- Current state, scope, open questions, architecture and decisions are documented.
- New AI chats can continue without previous chat history.

### Deliverables

- `README.md`
- `AGENTS.md`
- `docs/project/*`
- architecture docs
- decision records
- security/API/UI/testing/deployment/observability working docs

### Exit Criteria

- Documentation tree exists.
- `CURRENT_STATE.md` has a concrete next task.
- Major known decisions/TBDs are recorded.

---

## Phase 1 — PDR and Detailed Technical Design

### Goals

- Finalize the domain model.
- Design PostgreSQL schema.
- Define assurance-rule representation.
- Define integration adapter contract.
- Define API and frontend information architecture.
- Confirm security/testing/observability/deployment approach.
- Prepare specific SOC Engineering access/integration questions.

### Exit Criteria

- PDR is mature enough for review.
- No important architecture decision depends on an unstated assumption.
- Beyon-specific unknowns are isolated in `OPEN_QUESTIONS.md`.

---

## Phase 2 — Mock-First Technical Foundation

### Goals

- Initialize selected frontend/backend toolchains.
- Create PostgreSQL development environment.
- Create API and worker entry points from the same backend codebase.
- Implement adapter and normalization contracts.
- Implement synthetic/mock integration sources.

### Exit Criteria

- Worker can collect mock data.
- Data is normalized and persisted.
- API can read foundational domain data.
- No production access is required.

---

## Phase 3 — Core Assurance Engine

### Goals

Implement deterministic assurance for:

- ingestion,
- source freshness/reporting,
- infrastructure,
- integration/data health,
- customer-level aggregation.

### Exit Criteria

- Healthy/Warning/Critical/Unknown scenarios have tests.
- Data-confidence behavior is tested.
- Known Critical + partial data behaves correctly.
- Historical results remain explainable.

---

## Phase 4 — SOC Engineering Dashboard

### Goals

Build the operational experience for:

- customer/environment overview,
- customer assurance detail,
- ingestion,
- sources,
- infrastructure,
- issue explanation,
- integration health,
- recent history.

### Exit Criteria

A SOC Engineer can use mock data to follow the full MVP workflow without inspecting the database or backend directly.

---

## Phase 5 — Approved Real Integrations

### Goals

- Confirm authoritative systems and access.
- Implement approved read-only adapters.
- Validate resource mapping and normalized data.
- Replace selected mock sources with real/test integrations.

### Exit Criteria

At least the agreed pilot assurance signals are driven by approved real or controlled test data.

---

## Phase 6 — Validation and Hardening

### Goals

- Functional testing.
- Integration failure testing.
- Security review.
- Data freshness/staleness testing.
- Performance review for pilot scale.
- Documentation reconciliation.

### Exit Criteria

- Known MVP scenarios pass.
- Failure modes are visible and do not produce false Healthy results.
- Operational run/deployment instructions are documented.

---

## Phase 7 — Internship Delivery / Handover

### Deliverables

- final demo,
- reviewed PDR,
- architecture/data documentation,
- integration documentation,
- deployment/run documentation,
- test evidence,
- known limitations,
- future roadmap,
- clean repository handover.

---

## Future Expansion — Not a Commitment

Potential later areas include:

- additional cloud/infrastructure adapters,
- EDR coverage assurance,
- collector/pipeline assurance,
- richer behavioral baselines,
- advanced anomaly detection,
- guided engineering workflows,
- safe automation/remediation only if explicitly approved.
