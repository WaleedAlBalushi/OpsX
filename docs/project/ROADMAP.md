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

## Proposal / Concept Prototype — Completed Early Visual Sample

A mock-data-only clickable prototype exists under `prototype/`.

Its purpose is:

- proposal screenshots,
- explaining the concept to SOC Engineering,
- validating the workflow/UI direction,
- demonstrating customer assurance, integration health and linked operational context.

This prototype is intentionally outside the production implementation sequence and does not replace the phases below.

---

## Phase 1 — PDR and Detailed Technical Design

### Goals

- Finalize the domain model.
- Design PostgreSQL schema.
- Define assurance-rule representation.
- Define a provider-neutral connector contract and capability model.
- Define canonical normalized observations/domain structures.
- Define external resource mapping and provenance requirements.
- Define API and frontend information architecture.
- Define how customer and Beyon service-delivery infrastructure are represented.
- Define responsibility/ownership representation without inventing Beyon terminology.
- Define component/service dependency relationships and impact/blast-radius queries.
- Preserve a path for baseline-drift findings.
- Keep future workflow/notification capability extensible without adding remediation to the MVP.
- Confirm security/testing/observability/deployment approach.
- Plan Docker Compose as the local/demo/handover delivery target while leaving production hosting TBD.
- Prepare specific SOC Engineering access/integration questions.

### Exit Criteria

- PDR is mature enough for review.
- No important architecture decision depends on an unstated assumption.
- Beyon-specific unknowns are isolated in `OPEN_QUESTIONS.md`.
- The detailed model can represent customer assurance, Beyon service-delivery infrastructure, dependencies, responsibility and explainable impact.
- A new provider can conceptually fit by implementing the connector contract and normalization mapping rather than redesigning the core platform.

---

## Phase 2 — Mock-First Technical Foundation

### Goals

- Initialize selected frontend/backend toolchains.
- Create PostgreSQL development environment.
- Create API and worker entry points from the same backend codebase.
- Implement the connector/core capability contracts.
- Implement normalization contracts.
- Implement synthetic/mock connectors through the same path intended for real integrations.
- Seed realistic mock customer, service-delivery component and dependency data.
- Introduce Dockerfiles/Docker Compose early enough that local development can use the final runtime shape.

### Exit Criteria

- Worker can collect mock data through the connector boundary.
- Data is normalized and persisted.
- API can read foundational domain data.
- Mock shared infrastructure/dependency relationships can be queried.
- Integration health is visible independently of customer health.
- The core local stack can be started through documented Docker commands or is ready for that transition.
- No production access is required.

---

## Phase 3 — Core Assurance Engine

### Goals

Implement deterministic assurance for:

- ingestion,
- source freshness/reporting,
- infrastructure,
- integration/data health,
- customer-level aggregation,
- service-delivery infrastructure assurance,
- explainable dependency-based impact where justified by known relationships.

### Exit Criteria

- Healthy/Warning/Critical/Unknown scenarios have tests.
- Data-confidence behavior is tested.
- Known Critical + partial data behaves correctly.
- Historical results remain explainable.
- Shared-component impact can be derived without opaque AI scoring.
- Assurance logic consumes canonical OpsX data rather than provider-specific schemas.

---

## Phase 4 — SOC Engineering Dashboard

### Goals

Build the operational experience for:

- operations overview,
- customer/environment overview,
- customer assurance detail,
- ingestion,
- sources,
- customer and Beyon service-delivery infrastructure,
- issue explanation,
- integration health,
- recent history/change context,
- linked external ticket context,
- dependency/impact view where the model supports it.

### Exit Criteria

A SOC Engineer can use mock data to follow the full MVP workflow without inspecting the database or backend directly and can distinguish customer problems, Beyon delivery-infrastructure problems and OpsX data/integration problems.

---

## Phase 5 — Approved Real Integrations

### Goals

- Confirm authoritative systems and access.
- Implement approved read-only connectors using the common contract.
- Use the transport appropriate to each approved system rather than assuming all providers are REST APIs.
- Validate resource mapping, provenance and normalized data.
- Validate customer-to-service/component dependency mapping where available.
- Replace selected mock connectors with real/test connectors without changing core assurance logic.

### Exit Criteria

At least the agreed pilot assurance signals are driven by approved real or controlled test data, and replacing a mock provider with the approved connector does not require redesigning the core platform.

---

## Phase 6 — Validation and Hardening

### Goals

- Functional testing.
- Integration failure testing.
- Connector/normalization failure testing.
- Dependency/impact validation.
- Security review.
- Data freshness/staleness testing.
- Performance review for pilot scale.
- Container build/runtime validation.
- Documentation reconciliation.

### Exit Criteria

- Known MVP scenarios pass.
- Failure modes are visible and do not produce false Healthy results.
- Impact/dependency views do not overstate certainty.
- Docker-based local/demo startup is repeatable and documented.
- Operational run/deployment instructions are documented.

---

## Phase 7 — Internship Delivery / Handover

### Deliverables

- final demo,
- reviewed PDR,
- architecture/data documentation,
- integration/connector documentation,
- deployment/run documentation,
- Dockerfiles and Docker Compose for the approved local/demo stack,
- test evidence,
- known limitations,
- future roadmap,
- clean repository handover.

The handover target is that another engineer can start the local/demo stack using documented Docker commands without manually installing every service runtime.

---

## Future Expansion — Not a Commitment

Potential later areas include:

- additional cloud/infrastructure connectors,
- additional connector transports where justified,
- richer Beyon shared-service dependency maps,
- baseline/configuration drift assurance,
- EDR coverage assurance,
- collector/pipeline assurance,
- richer behavioral baselines,
- reliability/SLO-style objectives,
- approved workflow/notification automation,
- email/Teams/other notification channels,
- external ticket creation where explicitly approved,
- connector contract/schema versioning,
- connector conformance/test tooling,
- richer audit/change history,
- advanced anomaly detection,
- guided engineering workflows,
- safe automation/remediation only after explicit approval and separate security/design review.

Future capability is not permission to pre-build unnecessary complexity.
