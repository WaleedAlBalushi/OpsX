# OpsX Current State

**Last Updated:** 2026-09-24

## Current Phase

PDR and Technical Foundation.

The production application implementation has not started.

A separate mock-data-only clickable prototype now exists under `prototype/` for proposal screenshots, concept explanation, and SOC Engineering feedback.

## Current Objective

Complete the detailed technical design and PDR foundation before real backend/database/integration implementation, while preserving the prototype as a visual demonstration and keeping the repository as the project source of truth.

## Completed / Working Decisions

### Product

- Project name: OpsX.
- Primary confirmed MVP user: SOC Engineer.
- OpsX is an internal operational assurance platform.
- Core model remains expected state vs actual observed state.
- OpsX does not replace SIEM/Orryx, threat investigation, EDR, cloud/infrastructure monitoring, or external ticketing platforms.
- The product vision has expanded to include both customer assurance and Beyon service-delivery infrastructure assurance.
- OpsX should understand dependencies, responsibility/ownership and potential service impact where these can be represented deterministically and explainably.

See `PRODUCT_VISION.md` for the latest product picture.

### MVP

Working scope remains authoritative in `MVP_SCOPE.md` and includes:

- customer/environment overview,
- expected vs actual,
- ingestion assurance,
- source assurance,
- infrastructure assurance,
- issue explanation,
- integration/data health,
- recent history,
- read-only production integrations,
- mock-first development.

The expanded product vision must not silently turn future ideas into mandatory MVP scope.

### Assurance

- statuses: Healthy / Warning / Critical / Unknown;
- data confidence is separate: Complete / Partial / Stale / Unavailable;
- `NO DATA != HEALTHY`;
- `INTEGRATION DOWN != CUSTOMER COMPONENT DOWN`;
- known Critical conditions are not hidden by unavailable data elsewhere;
- MVP assurance is deterministic/explainable/configurable/testable;
- dependency/impact logic must remain explainable and must not become opaque AI root-cause scoring.

### Service-Delivery Infrastructure

Infrastructure assurance is now explicitly understood to include infrastructure Beyon is responsible for in delivering the managed service, not only customer-owned infrastructure.

Potential examples include approved AWS resources, collectors, pipelines, shared servers, gateways and other service-delivery components.

Exact infrastructure platforms/resources remain TBD with SOC Engineering/Beyon.

### Responsibility / Dependency / Impact

The detailed design should support:

- a managed service concept,
- responsibility/ownership for components/services,
- dependencies between components/services,
- shared components serving multiple environments,
- impact/blast-radius queries such as "which customers/services depend on this unhealthy component?",
- baseline drift findings where approved expected state and observed inventory differ.

Working responsibility categories such as Beyon / Customer / Third Party / Shared must be validated before becoming fixed production enums.

### Workflow / Notifications

A future OpsX capability may support approved workflows such as:

```text
Trigger -> Condition -> Notification/Action
```

Examples include email/notification on Critical assurance, integration failure alerts, and scheduled assurance summaries.

This is **not** current MVP production scope. The MVP remains read-only with no autonomous remediation or external production configuration changes.

### Architecture

- separate web frontend;
- modular-monolith backend;
- API and worker/scheduler are separate runtime processes from the same backend codebase;
- external systems are isolated behind adapters;
- external resource IDs map to internal OpsX components;
- provider data is normalized before assurance logic;
- normalized observations/results are persisted for history/explainability;
- PostgreSQL is the working primary datastore;
- no microservices;
- no Redis/message broker until justified.

### Technology Direction

Provisional production direction:

- Frontend: React + Vite + TypeScript.
- Backend: NestJS + TypeScript.
- Alternative backend: FastAPI + Python if Beyon requirements justify it.
- Authentication/SSO: TBD with Beyon.
- Deployment: TBD with Beyon.

The current `prototype/` is intentionally plain HTML/CSS/JavaScript and is not a production framework decision.

## Prototype Status

A clickable mock frontend prototype exists under `prototype/`.

Current prototype concepts include:

- operations overview,
- customer/environment assurance,
- Healthy / Warning / Critical / Unknown examples,
- data confidence,
- expected vs actual explanation,
- ingestion/source/infrastructure views,
- integration health,
- linked external-ticket context,
- recent history/activity,
- mock customer and integration data.

The prototype is synthetic only and has no real API, database, authentication, customer data or production integrations.

## Documentation Foundation

Authoritative/working documentation includes:

- `README.md`
- `AGENTS.md`
- `docs/project/PRODUCT_VISION.md`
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

Important unresolved items include:

- authoritative customer/package baseline source;
- GB/day ingestion source;
- source reporting/last-event system;
- customer and Beyon service-delivery infrastructure monitoring platforms;
- which AWS/shared internal components are relevant;
- component/service ownership and dependency sources;
- available read-only APIs;
- operational thresholds;
- pilot/test environment;
- corporate SSO/authorization;
- hosting/deployment platform;
- current daily manual engineering checks;
- approved notification/workflow channels and boundaries for any future automation.

## Current Work

The documentation foundation is established and the proposal/demo prototype is available.

The project should now return to the real plan: detailed technical design before production implementation.

## Next Exact Task

Design the detailed PostgreSQL/domain model, extending the original model to cover the expanded product vision without overbuilding future features.

At minimum evaluate/model:

- Customer,
- Environment,
- ManagedService,
- ServiceBaseline,
- BaselineItem,
- ManagedComponent,
- component/service responsibility,
- ComponentDependency / service dependency relationships,
- ExternalResourceMapping,
- Integration,
- Observation,
- AssuranceRule/configuration,
- AssuranceResult,
- IntegrationHealth,
- representation/query approach for derived impact/blast radius,
- baseline drift representation where justified.

The design must define:

- keys and relationships,
- baseline versioning/effective state,
- typed observation representation,
- customer/environment/service scoping,
- responsibility/ownership representation without inventing Beyon terminology,
- dependency direction and validity,
- rule/result provenance,
- timestamps/freshness,
- indexes for latest/current, history and dependency-impact queries,
- retention/deletion assumptions without inventing Beyon policy.

Future workflow/notification configuration should be considered for extensibility, but should not block the MVP data model or introduce remediation capability.

After the detailed model, update `DATA_MODEL.md`, relevant architecture docs/ADRs if needed, and this file.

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
