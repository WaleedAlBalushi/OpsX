---
name: opsx-assurance-check
description: Use when adding or changing an OpsX assurance check, status rule, threshold, freshness logic, finding/situation grouping or recovery verification — anything that decides Healthy/Degraded/Broken/Unknown. Not for connector plumbing or pure UI.
---

# OpsX assurance check

A check compares an **approved expectation** with **actual evidence** and returns an explainable result.

## Result shape
- `condition`: Healthy | Degraded | Broken | Unknown
- `evidence`: Fresh | Stale | Empty result | Integration failed | Not configured | Never observed
- `observed_at`, `source_time`, `expected`, `actual`, `explanation` (one plain sentence)

## Rules
1. **No evidence → Unknown**, never Healthy. Stale evidence → Unknown · Stale, even if the last value was good.
2. **Integration failed → Unknown** for the customer; the failure is raised on the integration itself.
3. **Unknown raises an issue** when it lasts beyond its window — silence must be visible.
4. Never hide a Broken because another part is Unknown.
5. Shared component failures (e.g. one forwarder for many customers) become **one situation**, not many alerts.
6. A cause is a hypothesis with a confidence and a "would be wrong if…" line.
7. Recovery = fresh evidence that the expectation is met again. Acknowledge ≠ recover.
8. Logic is a **pure function** (input → result) so it can be unit-tested without a database.

## Tests
Table-driven unit tests covering: healthy, degraded, broken, no data, stale, integration failed, not configured, boundary values at each threshold.

## Done when
- [ ] Pure function + table tests
- [ ] Explanation text reviewed for plain English
- [ ] Rule documented in `docs/architecture/ASSURANCE_CHECK_CATALOG.md`
