# ADR-0008 — Investigation-first UI and Evidence-bound Visualizations

- **Status:** Implemented, with known exceptions. Proposed on 2026-10-14 ("Proposed for acceptance with this
  documentation update; implementation patterns already present in October prototype"); no acceptance was recorded
  ([status note](#status-note-19-december-2026)).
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

## Status note, 19 December 2026

Added in a documentation review. It records what the repository shows; it is not an approval.

- **Implemented.** The rules named here live on in [`docs/frontend/design-language.md`](../frontend/design-language.md)
  and the UI rules of `AGENTS.md`. The `docs/DESIGN_PRINCIPLES.md` named in the decision left the tree on 13 December
  2026 (`9d0a196`); its last version is kept as
  [archive/pre-finalization-2026-12/DESIGN_PRINCIPLES.md](../archive/pre-finalization-2026-12/DESIGN_PRINCIPLES.md).
- **Known exceptions.** The first-generation web parts `web/src/pages` and `web/src/console` still follow older
  patterns ([limitations](../product/limitations.md#6-technical-debt)).
- **Not recorded:** an acceptance of this record by a named person.
- **Not validated:** the review condition. No usability test with SOC staff has been done
  ([testing](../testing/README.md#5-what-isnt-tested)).