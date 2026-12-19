# Progress — OpsX Project Foundation

**Date:** 2026-09-23  
**Phase:** PDR / Technical Foundation

## Work Completed

Established the initial OpsX project/product foundation and repository-context strategy.

## Product Decisions

- Product name: OpsX.
- Primary confirmed MVP user: SOC Engineer.
- Product purpose: operational assurance of managed customer environments.
- Core model: expected state vs actual telemetry/infrastructure state.
- OpsX does not replace SIEM/Orryx or threat investigation.
- Initial MVP is read-only.

## MVP Working Scope

- customer/environment overview,
- expected vs actual,
- ingestion assurance,
- source assurance,
- infrastructure assurance,
- issue explanation,
- integration/data health,
- recent history,
- mock-first development.

## Assurance Decisions

- statuses: Healthy / Warning / Critical / Unknown;
- data confidence is separate;
- `NO DATA != HEALTHY`;
- integration failure is not customer component failure;
- known Critical conditions must not be hidden by Unknown data elsewhere;
- MVP health decisions are deterministic/explainable.

## Architecture Decisions

- separate web frontend;
- modular-monolith backend;
- API and worker are separate runtime processes from the same backend codebase;
- external adapters;
- external resource mapping;
- normalization before core assurance;
- PostgreSQL working datastore;
- Redis/message broker not currently justified;
- historical observations/results retained for explainability.

## Technology Direction

Provisional:

- React + Vite + TypeScript frontend,
- NestJS + TypeScript backend,
- FastAPI/Python remains an alternative if Beyon requirements justify it.

## Context / Repository Decisions

- repository is the source of truth;
- AI chat history is temporary context;
- root `AGENTS.md` uses retrieval-led project instructions;
- `CURRENT_STATE.md` carries live handoff state;
- ADRs carry durable decision rationale;
- progress files are historical, not current truth.

## Remaining Beyon Dependencies

See `../project/OPEN_QUESTIONS.md`.

## Next Stage

Complete the detailed domain/PostgreSQL data model and continue the PDR technical design before application implementation.
