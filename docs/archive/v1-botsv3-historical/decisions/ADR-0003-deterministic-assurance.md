# ADR-0003: Deterministic and Explainable MVP Assurance

**Status:** Accepted  
**Date:** 2026-09-23

## Context

SOC Engineers must trust why OpsX reports a customer/component as Healthy, Warning, Critical or Unknown.

The MVP checks are based on expected state, thresholds, freshness and existing monitoring states.

## Decision

MVP assurance decisions are deterministic, configurable, explainable and directly testable.

Do not use an LLM or opaque AI score to decide core health state.

## Rationale

Operational assurance requires predictable behavior and a clear reason:

```text
Expected + Actual + Rule = Result
```

This also makes validation with SOC Engineering practical.

## Consequences

Every rule/result must preserve enough context to explain the decision.

AI may be considered later for assistance/summarization/troubleshooting, but should not silently replace authoritative deterministic health evaluation.

## Revisit When

Revisit only if a future use case clearly benefits from probabilistic analysis and the deterministic source of truth remains clear.
