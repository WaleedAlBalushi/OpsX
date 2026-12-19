# OpsX Current State

**Last Updated:** 2026-09-23

## Current Phase

PDR and Technical Foundation.

Application implementation has not started.

## Current Objective

Complete the detailed technical design and PDR foundation before initializing application code, while keeping the repository as the source of truth for new engineers/AI agents.

## Completed / Working Decisions

### Product

- Project name: OpsX.
- Primary confirmed MVP user: SOC Engineer.
- OpsX is an internal operational assurance platform.
- Core model: expected customer service vs actual security/telemetry + infrastructure state.
- OpsX does not replace SIEM/Orryx, threat investigation, EDR or infrastructure-monitoring platforms.

### MVP

Working scope is authoritative in `MVP_SCOPE.md` and includes:

- customer/environment overview,
- expected vs actual,
- ingestion assurance,
- source assurance,
- infrastructure assurance,
- issue explanation,
- integration/data health,
- recent history,
- read-only integrations,
- mock-first development.

### Assurance

- statuses: Healthy / Warning / Critical / Unknown;
- data confidence is separate: Complete / Partial / Stale / Unavailable;
- `NO DATA != HEALTHY`;
- `INTEGRATION DOWN != CUSTOMER COMPONENT DOWN`;
- known Critical conditions are not hidden by unavailable data elsewhere;
- MVP assurance is deterministic/explainable/configurable/testable.

### Architecture

- separate web frontend;
- modular-monolith backend;
- API and worker/scheduler are separate runtime processes from the same backend codebase;
- external systems are isolated behind adapters;
- external resource IDs map to internal ManagedComponents;
- provider data is normalized before assurance logic;
- normalized observations/results are persisted for history/explainability;
- PostgreSQL is the working primary datastore;
- no microservices;
- no Redis/message broker until justified.

### Technology Direction

Provisional:

- Frontend: React + Vite + TypeScript.
- Backend: NestJS + TypeScript.
- Alternative backend: FastAPI + Python if Beyon requirements justify it.
- Authentication/SSO: TBD with Beyon.
- Deployment: TBD with Beyon.

## Documentation Foundation

Present/planned authoritative documentation:

- `README.md`
- `AGENTS.md`
- `docs/project/MVP_SCOPE.md`
- `docs/project/OPEN_QUESTIONS.md`
- `docs/project/ROADMAP.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/architecture/ASSURANCE_MODEL.md`
- `docs/architecture/DATA_MODEL.md`
- `docs/architecture/DATA_FLOW.md`
- `docs/architecture/diagrams/OPSX_OVERVIEW.md`
- `docs/integrations/README.md`
- `docs/security/SECURITY.md`
- `docs/api/API.md`
- `docs/ui/UI.md`
- `docs/deployment/DEPLOYMENT.md`
- `docs/testing/TESTING.md`
- `docs/observability/OBSERVABILITY.md`
- `docs/decisions/*`
- `docs/progress/*`
- `docs/pdr/PDR.md`

## Current Beyon/SOC Engineering Dependencies

See `OPEN_QUESTIONS.md`.

The most important unresolved items are:

- authoritative customer/package baseline source;
- GB/day ingestion source;
- source reporting/last-event system;
- infrastructure monitoring platforms;
- available read-only APIs;
- operational thresholds;
- pilot/test environment;
- corporate SSO/authorization;
- hosting/deployment platform;
- current daily manual engineering checks.

## Current Work

Repository/documentation foundation is established.

The project is ready to move from high-level architecture into the detailed domain/PostgreSQL model.

## Next Exact Task

Design the detailed PostgreSQL/domain model for:

- Customer,
- Environment,
- ServiceBaseline,
- BaselineItem,
- ManagedComponent,
- ExternalResourceMapping,
- Integration,
- Observation,
- AssuranceRule/configuration,
- AssuranceResult,
- IntegrationHealth.

The design must define:

- keys and relationships,
- baseline versioning/effective state,
- typed observation representation,
- customer/environment scoping,
- rule/result provenance,
- timestamps/freshness,
- indexes for latest/current and history queries,
- retention/deletion assumptions without inventing Beyon policy.

After the detailed data model, update `DATA_MODEL.md`, relevant ADRs if needed, and this file.

## End-of-Session Rule

For every meaningful session:

1. update affected authoritative docs;
2. record significant decisions in ADRs;
3. update open questions;
4. add a progress entry only for meaningful milestones;
5. update this file;
6. leave a concrete Next Exact Task;
7. verify/commit changes as appropriate.

A new AI agent must be able to continue without previous chat history.
