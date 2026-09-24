# Architecture Decision Records (ADRs)

This directory records significant OpsX technical/product architecture decisions and their rationale.

## Why ADRs Exist

`CURRENT_STATE.md` explains where the project is now.

Progress files explain what happened.

ADRs explain:

> **Why did we choose this durable design?**

This prevents future developers/AI agents from accidentally reversing deliberate decisions without understanding the context.

## Status Values

Use:

- `Proposed`
- `Accepted`
- `Superseded`
- `Rejected`

## ADR Template

```markdown
# ADR-XXXX: Decision Title

**Status:** Proposed | Accepted | Superseded | Rejected
**Date:** YYYY-MM-DD

## Context

What problem/constraint requires a decision?

## Decision

What was decided?

## Alternatives Considered

What realistic alternatives were considered?

## Rationale

Why does this decision fit OpsX?

## Consequences

What becomes easier/harder? What constraints follow?

## Revisit When

What future condition would justify reviewing the decision?
```

## Current ADRs

- `ADR-0001-initial-application-architecture.md`
- `ADR-0002-postgresql-primary-datastore.md`
- `ADR-0003-deterministic-assurance.md`
- `ADR-0004-mock-first-read-only-integrations.md`
- `ADR-0005-universal-integration-layer.md`
