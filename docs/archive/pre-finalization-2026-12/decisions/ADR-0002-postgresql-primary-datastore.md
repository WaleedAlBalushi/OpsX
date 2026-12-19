# ADR-0002: PostgreSQL as Primary Persistent Datastore

**Status:** Proposed  
**Date:** 2026-09-23

## Context

OpsX requires relational customer/environment data, expected baselines, component mappings, integrations, normalized observations, assurance results and history.

## Decision

Use PostgreSQL as the working primary persistent datastore.

Do not add Redis, a time-series database, document database or second datastore without a demonstrated requirement.

## Alternatives Considered

- document database,
- dedicated time-series database,
- Redis as primary/current-state store,
- multiple specialized datastores from the start.

## Rationale

PostgreSQL can support the current relational model, history, indexing and transactional consistency while keeping infrastructure simple.

The pilot does not yet justify specialized storage.

## Consequences

- Observation volume/indexing/retention must be designed carefully.
- Current state can initially be derived from historical records.
- JSONB may be used selectively, but should not replace typed domain modeling.

## Revisit When

Revisit if measured pilot/production workloads show that PostgreSQL cannot meet a specific retention, query, throughput or latency requirement.
