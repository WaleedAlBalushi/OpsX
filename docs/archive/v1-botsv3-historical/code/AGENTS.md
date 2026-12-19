# OpsX Agent Instructions

OpsX is a **self-hosted, organization-neutral operational-assurance platform** for SOC / Security Engineering teams.

Beyon Cyber is the first reference use case, but the core platform must not hard-code Beyon-specific systems, names, thresholds or deployment assumptions.

## Source of Truth

The Git repository is authoritative. Before changes:

1. inspect the repository;
2. read `README.md`;
3. read `docs/project/CURRENT_STATE.md`;
4. read `docs/project/OPEN_QUESTIONS.md`;
5. read relevant architecture/MVP/integration docs;
6. read accepted ADRs;
7. inspect affected code/tests.

## Current Product Focus

The first validated reference domain is managed log-pipeline assurance:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Error Signals
```

Important confirmed problems include:

- license / ingestion issues;
- SIEM errors;
- host/source not reporting;
- actionable operational errors mixed with ignorable noise.

See `docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md`.

## Core Architecture Rules

Treat these as constraints unless an accepted ADR changes them:

- self-hosted, one organization per deployment initially;
- separate web frontend;
- modular-monolith backend;
- API and worker/scheduler run separately from the same backend codebase/image;
- PostgreSQL primary datastore;
- Docker Compose local/demo/self-hosted target;
- universal provider-neutral connector layer;
- external IDs map to internal `ManagedComponent` records;
- normalize provider data before assurance logic;
- preserve typed observations and provenance;
- deterministic/explainable/configurable/testable assurance;
- no LLM deciding Healthy / Warning / Critical / Unknown in the MVP;
- integration health separate from managed-service/component health;
- `NO DATA != HEALTHY`;
- `INTEGRATION DOWN != CUSTOMER COMPONENT DOWN`;
- assurance status and data confidence are separate;
- no microservices, Redis, broker or Kubernetes without demonstrated need.

## Universal Integration Principle

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

Mock and real connectors must use the same contract/path.

Connectors may use REST, SDKs, approved read-only DB access, polling, webhooks or controlled imports as appropriate.

## MVP Boundaries

Initial production integrations are read-only.

Do not add:

- autonomous remediation;
- production configuration changes;
- command execution from troubleshooting UI;
- full workflow builder;
- ticket-management replacement;
- hosted multi-tenant SaaS behavior;
- opaque AI health/root-cause decisions.

Guided troubleshooting is read-only context/runbook guidance in the MVP.

## Working Technology Direction

- Frontend: React + Vite + TypeScript
- Backend: NestJS + TypeScript
- Database: PostgreSQL
- Orchestration: Docker Compose

Change deliberately only if a real requirement justifies it.

## Important Docs

```text
README.md
AGENTS.md
docs/project/CURRENT_STATE.md
docs/project/PRODUCT_VISION.md
docs/project/MVP_SCOPE.md
docs/project/OPEN_QUESTIONS.md
docs/project/ROADMAP.md
docs/project/SOC_ENGINEERING_FINDINGS_2026-09-27.md
docs/architecture/ARCHITECTURE.md
docs/architecture/FOUNDATION_MODEL.md
docs/architecture/DATA_MODEL.md
docs/architecture/DATA_FLOW.md
docs/architecture/ASSURANCE_MODEL.md
docs/integrations/README.md
docs/ui/UI.md
docs/deployment/DEPLOYMENT.md
docs/decisions/*
docs/progress/*
```

## Unknown Organization-Specific Facts

Do not invent:

- baseline/inventory source;
- SIEM/indexer connector details;
- collector interfaces;
- VPN/transport health source;
- ingestion/license data source;
- real error catalogue;
- thresholds/freshness rules;
- credentials/access;
- production hosting/SSO;
- retention/data-governance rules.

Keep these mockable/configurable until confirmed.

## Security Guardrails

Never commit secrets, credentials, real customer-sensitive data or confidential production infrastructure details.

Use environment/secret references. `.env.example` contains placeholders only.

## Change Discipline

- search for existing abstractions before adding new ones;
- keep changes coherent and minimal;
- update docs/contracts when architecture/schema/API behavior changes;
- add ADRs for durable decisions;
- do not silently conflict with accepted ADRs.

## Testing Expectations

Assurance tests must cover:

- Healthy / Warning / Critical / Unknown;
- stale/unavailable data;
- integration failures;
- source not reporting;
- ingestion/license issue;
- actionable operational error;
- known benign error ignored;
- shared dependency impact.

Connector tests must not require live production systems.

## End-of-Session Rule

For meaningful sessions:

1. verify work;
2. update authoritative docs;
3. record significant decisions;
4. update open questions;
5. add progress history for meaningful milestones;
6. update `CURRENT_STATE.md`;
7. leave a concrete Next Exact Task.
