# OpsX Current State

**Last Updated:** 2026-09-24

## Current Phase

PDR and Technical Foundation.

The production application implementation has not started.

A separate mock-data-only clickable prototype now exists under `prototype/` for proposal screenshots, concept explanation, and SOC Engineering feedback.

## Current Objective

Complete the detailed technical design and PDR foundation before real backend/database/integration implementation, while preserving the prototype as a visual demonstration and keeping the repository as the project source of truth.

A major architecture goal is now explicit: OpsX must support many different external systems through a provider-neutral connector layer so new technologies can be added without redesigning the core platform.

## Completed / Working Decisions

### Product

- Project name: OpsX.
- Primary confirmed MVP user: SOC Engineer.
- OpsX is an internal operational assurance platform.
- Core model remains expected state vs actual observed state.
- OpsX does not replace SIEM/Orryx, threat investigation, EDR, cloud/infrastructure monitoring, or external ticketing platforms.
- The product vision includes both customer assurance and Beyon service-delivery infrastructure assurance.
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

Infrastructure assurance includes infrastructure Beyon is responsible for in delivering the managed service, not only customer-owned infrastructure.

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

### Universal Integration Layer

OpsX now has an explicit provider-neutral integration principle:

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

Each external system should sit behind a connector/adapter that maps provider-specific data into canonical OpsX domain structures and observations.

The connector architecture should be capability-based so different systems can expose only what they support, such as:

- connection testing,
- resource discovery,
- observation/metric collection,
- health/alarm collection,
- relationship/dependency discovery,
- ticket/workflow-context collection,
- integration-health reporting.

The architecture must not assume that every provider uses REST. Approved connectors may use APIs, cloud SDKs, read-only database access, scheduled polling, webhooks, controlled import mechanisms, or future event/stream patterns where justified.

External resource identities remain mapped to internal OpsX components through `ExternalResourceMapping`.

Normalization must preserve provenance so OpsX can still explain which integration supplied an observation and when it was observed/received.

This decision is recorded in `docs/decisions/ADR-0005-universal-integration-layer.md`.

### Workflow / Notifications

A future OpsX capability may support approved workflows such as:

```text
Trigger -> Condition -> Notification/Action
```

Examples include email/notification on Critical assurance, integration failure alerts, and scheduled assurance summaries.

This is **not** current MVP production scope. The MVP remains read-only with no autonomous remediation or external production configuration changes.

Future outbound notification/action integrations should use their own connector boundary rather than being hard-coded to one provider.

### Architecture

- separate web frontend;
- modular-monolith backend;
- API and worker/scheduler are separate runtime processes from the same backend codebase;
- provider-specific systems are isolated behind a universal connector/adapter layer;
- external resource IDs map to internal OpsX components;
- provider data is normalized into canonical OpsX structures before assurance logic;
- normalized observations/results are persisted for history/explainability;
- PostgreSQL is the working primary datastore;
- no microservices;
- no Redis/message broker until justified.

### Technology / Delivery Direction

Provisional production direction:

- Frontend: React + Vite + TypeScript.
- Backend: NestJS + TypeScript.
- Alternative backend: FastAPI + Python if Beyon requirements justify it.
- PostgreSQL: working primary datastore.
- Docker Compose: working local/demo/handover delivery target.
- Authentication/SSO: TBD with Beyon.
- Production hosting/runtime: TBD with Beyon.

The current `prototype/` is intentionally plain HTML/CSS/JavaScript and is not a production framework decision.

Docker should be introduced during the technical foundation rather than left until the final handover. The intended eventual local/demo runtime is approximately:

```text
frontend
api
worker
postgres
```

with API and worker using the same backend image but different runtime commands.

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
- which integration mechanisms are available per system (API, database, webhook, export, SDK, etc.);
- available read-only credentials/access;
- operational thresholds;
- pilot/test environment;
- corporate SSO/authorization;
- production hosting/deployment platform;
- current daily manual engineering checks;
- approved notification/workflow channels and boundaries for any future automation.

## Current Work

The documentation foundation is established and the proposal/demo prototype is available.

The platform architecture now includes a provider-neutral connector layer and Docker Compose is the working local/demo/handover target.

The project should now return to the real plan: detailed technical design before production implementation.

## Next Exact Task

Design the detailed domain/PostgreSQL model **together with the connector contract and canonical observation model**, so the persistence layer and universal integration layer agree before implementation begins.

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
- connector capability representation,
- normalized Observation,
- observation provenance/source metadata,
- AssuranceRule/configuration,
- AssuranceResult,
- IntegrationHealth,
- representation/query approach for derived impact/blast radius,
- baseline drift representation where justified.

The design must define:

- keys and relationships,
- baseline versioning/effective state,
- typed observation representation,
- canonical normalized fields vs provider-specific supplemental metadata,
- customer/environment/service scoping,
- responsibility/ownership representation without inventing Beyon terminology,
- dependency direction and validity,
- connector responsibilities and capability boundaries,
- resource mapping and provenance,
- rule/result provenance,
- timestamps/freshness,
- indexes for latest/current, history and dependency-impact queries,
- retention/deletion assumptions without inventing Beyon policy.

Future workflow/notification configuration, connector versioning, richer audit functionality and connector conformance tooling should remain extensible but should not block the MVP model or first technical foundation.

After the detailed model/contract, update `DATA_MODEL.md`, integration docs, relevant ADRs if needed, and this file.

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
