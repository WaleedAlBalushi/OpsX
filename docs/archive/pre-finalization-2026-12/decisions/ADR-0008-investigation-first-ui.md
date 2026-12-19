# ADR-0008 — Investigation-first UI and Evidence-bound Visualizations

- **Status:** Proposed for acceptance with this documentation update; implementation patterns already present in October prototype.
- **Date:** 2026-10-14
- **Scope:** All new OpsX frontend additions/refactors.

## Context

Early OpsX UI iterations mixed portfolio summary, detailed findings, diagnostics, inventory, charts and incident data into dense dashboards. Each new feature tended to introduce its own card, CSS conventions and visual language, making pages noisy and hard for SOC engineers to scan. The October redesign introduced a routed shell and focused investigation workspaces, but future work could regress without a shared rule set.

## Decision

Adopt `docs/DESIGN_PRINCIPLES.md` as the default implementation/review standard. Route ownership follows portfolio -> customer -> service -> device -> issue/evidence. Keep global navigation limited; use tabs/selection inspectors/deep detail to reveal information gradually. A new diagram/chart must be grounded in trustworthy, labeled data and answer a specific question. Keep status, confidence, provenance, freshness and modeled-vs-observed distinct. Dark/light, responsive, accessible states and regression checks are mandatory.

## Consequences

- Better findability, lower screen noise and predictable UX as functionality grows.
- More upfront planning, deliberate reuse and occasional cross-component cleanup.
- Some existing CSS/styles require gradual consolidation; this ADR does not claim the current frontend fully conforms already.
- Reviewers should request changes to screens that overload Overview, fabricate visualization data, conflate health semantics or bypass shell conventions.

## Rejected alternatives

- One enormous dashboard containing every feature.
- A new sidebar route for every metric/check.
- A different card/color scheme per component.
- Placeholder/sample chart points when evidence is missing.

## Review

Revisit if field SOC Engineering usability evidence supports a different hierarchy. Document exceptions, don't silently drift.