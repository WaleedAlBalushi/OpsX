# ADR-0001: Initial Application Architecture

**Status:** Accepted  
**Date:** 2026-09-23

## Context

OpsX requires:

- an internal SOC Engineering web interface,
- continuous background collection,
- external integration adapters,
- normalization,
- deterministic assurance evaluation,
- persistent historical state,
- backend APIs.

The internship project needs clean boundaries without unnecessary distributed-system complexity.

## Decision

Use:

- separate web frontend,
- one modular-monolith backend codebase,
- API runtime and worker/scheduler runtime as separate processes from the same backend application,
- PostgreSQL as the working primary datastore,
- adapter + normalization boundaries around external systems.

Do not use microservices for the initial system.

## Alternatives Considered

### Everything inside the frontend/full-stack web framework

Rejected as the working architecture because background collection/assurance must operate independently of user HTTP activity.

### Microservices

Rejected for the MVP because independent services would add deployment, networking, observability and coordination complexity without a demonstrated need.

## Rationale

A modular monolith keeps the project manageable while creating clean module boundaries that could be extracted later only if scale/ownership requires it.

## Consequences

- API and worker can scale/run independently as processes.
- Domain logic stays in one backend codebase.
- Module boundaries must be maintained deliberately.
- Cross-module coupling should be controlled.
- Future extraction remains possible.

## Revisit When

Revisit if a component has a demonstrated need for independent deployment, scaling, security isolation, failure isolation or ownership.
