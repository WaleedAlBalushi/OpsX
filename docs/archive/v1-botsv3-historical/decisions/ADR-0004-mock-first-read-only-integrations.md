# ADR-0004: Mock-First and Read-Only MVP Integrations

**Status:** Accepted  
**Date:** 2026-09-23

## Context

Real Beyon access, pilot environment and authoritative systems are not yet confirmed.

Development must continue without production credentials while preserving a path to real validation.

## Decision

- Build core OpsX using mock/synthetic/sanitized data first.
- Mock and real integrations must use the same adapter/normalization contracts.
- Approved production/pilot integrations are read-only in the MVP.
- Do not implement remediation/write actions against external operational systems.

## Rationale

This allows development before access approval and reduces operational risk during the internship.

## Consequences

- Mock adapters must behave like real integrations, including failures/staleness.
- Real adapters should replace mocks without bypassing normalization/persistence/assurance.
- Write/remediation capabilities remain future scope.

## Revisit When

Revisit if SOC Engineering explicitly approves a future operational workflow requiring controlled write actions and a separate security/design review is completed.
