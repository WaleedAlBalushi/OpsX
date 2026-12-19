# ADR-0002: PostgreSQL as Primary Persistent Datastore

**Status:** Implemented. Proposed on 2026-09-23; no acceptance was recorded ([status note](#status-note-19-december-2026)).  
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

## Status note, 19 December 2026

Added in a documentation review. It records what the repository shows; it is not an approval.

- **Implemented.** `deploy/docker-compose.yml` runs `postgres:17-alpine` as OpsX's only database. `server/migrations/`
  holds 82 migrations; the first, `202610261200_foundation.sql`, came with commit `79b2f60` on 27 October 2026.
- **No second datastore in the product.** Temporal was tried only in the second foundation, which never ran against a
  real system and is kept in the tag `archive/opsx-next-foundation` ([history](../HISTORY.md); its design:
  [archive copy](../archive/opsx-next-foundation/02-architecture.md)).
- **Not recorded:** an acceptance of this record by a named person. The decision holds in practice; the original
  "Proposed" is kept above as history.
- **Not measured:** the "Revisit when" condition. No pilot or production workload exists yet
  ([limitations](../product/limitations.md)).
