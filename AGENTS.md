# OpsX Agent Instructions

OpsX is an internal **SOC Engineering Operations & Assurance Platform** for Beyon Cyber.

This file contains durable instructions for AI coding agents. Keep it compact. Detailed project knowledge belongs in retrievable repository docs, not in this file and not only in chat history.

## Retrieval-Led Reasoning

**Prefer retrieval-led reasoning over pre-training-led reasoning for OpsX tasks.**

The Git repository is the project source of truth. Previous AI conversations are temporary context, not authoritative project memory.

Before making changes, first inspect the repository, then retrieve the relevant project docs, then inspect the affected code/tests. Do not redesign established patterns from memory or generic best practices before understanding the existing project.

## Startup Procedure

Before changing code, architecture, schemas, integrations, or project documentation:

1. Inspect the repository structure and working tree.
2. Read `README.md`.
3. Read `docs/project/CURRENT_STATE.md` if it exists.
4. Read `docs/project/OPEN_QUESTIONS.md` if it exists.
5. Use the docs index below to retrieve only the files relevant to the task.
6. Read applicable accepted ADRs under `docs/decisions/`.
7. Inspect the existing implementation and tests for the area being changed.
8. Confirm the current documented task and constraints before editing.

## Project Boundaries

OpsX answers:

> Is everything Beyon is responsible for in this managed customer environment healthy and behaving as expected?

OpsX compares expected customer service/package state with live security/telemetry and infrastructure health, then produces explainable operational assurance for SOC Engineers.

OpsX is **not** a SIEM, Orryx replacement, threat-investigation platform, EDR replacement, monitoring-platform replacement, or automatic-remediation platform in the MVP.

Primary confirmed MVP user: **SOC Engineer**.

MVP production integrations: **read-only**.

## Working Architecture Rules

Treat these as current constraints unless an accepted ADR changes them:

- Separate web frontend.
- One modular-monolith backend codebase.
- Backend API and worker/scheduler run as separate processes from the same backend application/codebase.
- PostgreSQL is the working primary persistent datastore.
- No microservices without a documented requirement and ADR.
- No Redis, message broker, second database, or new infrastructure dependency without a demonstrated requirement.
- External systems must be isolated behind integration adapters.
- Vendor-specific data must be normalized before core assurance logic consumes it.
- External resource IDs must map to internal OpsX managed components.
- Observations must preserve semantic types; do not reduce all values to generic strings or uncontrolled JSON.
- Preserve historical observations/results for explainability and auditability.
- MVP assurance decisions must be deterministic, explainable, configurable, and testable.
- Do not use an LLM to decide `Healthy`, `Warning`, `Critical`, or `Unknown` in the MVP.
- Integration health and customer/component health are separate concepts.
- `NO DATA != HEALTHY`.
- `INTEGRATION DOWN != CUSTOMER COMPONENT DOWN`.
- Assurance status and data confidence are separate concepts.

## Current Technology Direction

Working choices only; accepted ADRs/docs override this summary when finalized:

- Frontend: React + Vite + TypeScript — provisional.
- Backend: NestJS + TypeScript — provisional.
- Alternative backend: FastAPI + Python if Beyon standards or requirements justify it.
- Database: PostgreSQL — working choice.
- Redis: not currently justified.
- Authentication/SSO: TBD with Beyon.
- Deployment platform: TBD with Beyon.

## Docs Index

Retrieve the smallest relevant set of docs for the task.

```text
[OpsX Docs Index]
|README.md: project overview, problem, MVP, boundaries, high-level architecture
|AGENTS.md: agent workflow, durable engineering rules, retrieval map
|docs/project/CURRENT_STATE.md: current phase, completed work, WIP, blockers, next exact task
|docs/project/MVP_SCOPE.md: authoritative MVP inclusions/exclusions and success criteria
|docs/project/OPEN_QUESTIONS.md: Beyon/SOC Engineering facts that must not be guessed
|docs/project/ROADMAP.md: phases, milestones, sequencing
|docs/architecture/ARCHITECTURE.md: detailed system/application architecture and module boundaries
|docs/architecture/ASSURANCE_MODEL.md: assurance statuses, confidence, deterministic aggregation, rule principles
|docs/architecture/DATA_MODEL.md: domain entities, relationships, PostgreSQL design, history/current-state strategy
|docs/architecture/DATA_FLOW.md: collection -> normalization -> persistence -> assurance -> API/UI
|docs/architecture/diagrams/: architecture/data-flow diagrams
|docs/integrations/: adapter contract, per-integration auth, permissions, fields, mapping, failures, tests
|docs/security/SECURITY.md: auth, authorization, secrets, data handling, customer separation, security requirements
|docs/api/API.md: API boundaries, draft resources, conventions, error model
|docs/ui/UI.md: frontend information architecture, UX rules, status/freshness presentation
|docs/deployment/DEPLOYMENT.md: runtime units, environments, configuration and deployment TBDs
|docs/testing/TESTING.md: test strategy and required assurance/integration failure scenarios
|docs/observability/OBSERVABILITY.md: OpsX platform, worker and integration-health observability
|docs/decisions/: ADRs for important technical decisions and rationale
|docs/progress/: dated milestone/session history; historical context, not current truth
|docs/pdr/PDR.md: formal PDR working shell until the design is mature
```

If a referenced document does not exist yet, do not invent its contents.

## Task-Specific Retrieval

- Architecture -> `ARCHITECTURE.md` + relevant ADRs.
- Assurance rules -> `ASSURANCE_MODEL.md` + `MVP_SCOPE.md` + relevant data/integration docs.
- Database/domain -> `DATA_MODEL.md` + relevant ADRs.
- Collection/normalization -> `DATA_FLOW.md` + relevant integration docs.
- Integration -> that integration doc + `DATA_FLOW.md` + `SECURITY.md`.
- API -> `docs/api/API.md` + relevant domain docs.
- UI -> `docs/ui/UI.md` + API contract + MVP scope.
- Authentication/security -> `docs/security/SECURITY.md` + relevant ADRs.
- Deployment/infrastructure -> `docs/deployment/DEPLOYMENT.md` + architecture/security docs + ADRs.
- Testing -> `docs/testing/TESTING.md` + the contract being tested.
- Observability -> `docs/observability/OBSERVABILITY.md` + integration/data-flow docs.

Do not skip documentation that defines a contract you are changing.

## Beyon-Specific Unknowns

Do not assume missing internal Beyon details. Known areas requiring confirmation may include:

- authoritative customer/package baseline source,
- GB/day ingestion source,
- source-health / last-event system,
- infrastructure monitoring platforms,
- Cribl relevance,
- available read-only APIs,
- operational/freshness thresholds,
- pilot environment,
- authentication/SSO,
- hosting/deployment environment,
- current SOC Engineering manual workflow.

When a required fact is unknown:

1. Check `docs/project/OPEN_QUESTIONS.md`.
2. Do not silently choose an answer.
3. Keep the design configurable/mockable where reasonable.
4. Mark it `TBD — Confirm with SOC Engineering/Beyon`.
5. Ask the user only if it blocks the current task.

## Mock-First Rule

OpsX must be developable without production access.

Mock/synthetic adapters and real adapters must use the same internal contract. Do not create throwaway mock paths that bypass normalization, persistence, assurance, or integration-health behavior.

## Change Discipline

Before creating something new:

- search for an existing abstraction, utility, schema, component, or document;
- extend established patterns before creating parallel ones;
- make the smallest coherent change that satisfies the task;
- avoid unrelated refactors;
- do not add dependencies merely for convenience;
- do not replace documented architecture because another pattern is fashionable.

If a change conflicts with an accepted ADR or authoritative doc, surface the conflict and update the decision deliberately rather than silently diverging.

## Security Guardrails

Never commit or expose passwords, API keys, access tokens, private keys/certificates, production credentials, real customer-sensitive data, or confidential internal infrastructure details unless explicitly approved for the repository.

Use secure configuration/environment variables for secrets. `.env.example` may contain names/placeholders only.

Keep MVP external-system permissions read-only. Do not add remediation/write actions merely because an external API supports them.

## Verification

Use the repository's actual configured commands; do not invent unsupported commands.

Once the toolchain exists, this section must be updated with exact commands for formatting, linting, type checking, unit tests, integration tests, end-to-end tests, and build verification.

Assurance logic should receive direct tests for Healthy, Warning, Critical, Unknown, stale-data, integration-failure, and customer-level aggregation paths.

Integration adapters must be testable without live production dependencies.

## Documentation Updates

Documentation is part of the implementation.

- Architecture changed -> update architecture docs; ADR if significant.
- Assurance behavior changed -> update `ASSURANCE_MODEL.md`.
- Domain/schema changed -> update `DATA_MODEL.md`.
- Data flow changed -> update `DATA_FLOW.md`.
- Integration changed -> update its integration doc.
- Security/auth changed -> update `SECURITY.md`.
- API contract changed -> update `API.md`.
- UI contract/pattern changed -> update `UI.md`.
- Deployment changed -> update `DEPLOYMENT.md`.
- Test strategy changed -> update `TESTING.md`.
- Observability changed -> update `OBSERVABILITY.md`.
- MVP boundary changed -> update `MVP_SCOPE.md` and relevant decision record.

Avoid duplicating detailed truth across many files. Keep one authoritative document per topic and index/link to it elsewhere.

## Context Continuity / End of Session

For every meaningful development/design session, leave the repo so a new agent can continue without previous chat history.

Before ending:

1. Verify the work.
2. Update affected authoritative docs.
3. Record significant architectural decisions in ADRs when appropriate.
4. Add a dated `docs/progress/` entry only for meaningful milestones/substantial sessions.
5. Update `docs/project/CURRENT_STATE.md`.
6. Ensure `CURRENT_STATE.md` contains a concrete **Next Exact Task**.
7. Reflect unresolved blockers/dependencies in `OPEN_QUESTIONS.md` where appropriate.

Good next task:

```text
Design the detailed domain/PostgreSQL model for Customer, Environment, ServiceBaseline,
BaselineItem, ManagedComponent, ExternalResourceMapping, Integration, Observation,
AssuranceRule, AssuranceResult and IntegrationHealth.
```

Bad next task:

```text
Continue backend work.
```

## Repository Truth and Conflicts

Use this practical hierarchy when repository docs disagree:

1. Explicit current user instruction for the task.
2. Accepted ADRs and authoritative architecture/security/data-contract docs for durable decisions.
3. `CURRENT_STATE.md` for current phase, WIP, blockers, and next task.
4. Component/integration/API/UI docs for local contracts.
5. `MVP_SCOPE.md` for scope boundaries.
6. `README.md` for high-level understanding.
7. `docs/progress/` for historical context only.

If a current request intentionally changes an established decision, update the authoritative docs/ADR so the repository remains internally consistent.

## Git Safety

- Do not force-push or rewrite shared history unless explicitly requested.
- Do not commit secrets or sensitive operational data.
- Keep commits focused when committing is part of the task.
- Do not create or push commits unless the user/task explicitly asks for Git actions.

## Definition of Done

For meaningful work, completion means:

- requested behavior/design is implemented or documented,
- relevant tests/verification pass or limitations are reported,
- project boundaries were respected,
- relevant documentation is synchronized,
- important decisions are recorded,
- `CURRENT_STATE.md` remains accurate,
- the next agent can continue without relying on this conversation.
