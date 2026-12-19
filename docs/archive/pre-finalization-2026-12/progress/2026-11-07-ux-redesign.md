# UX redesign (2026-11-07)

Design system in `web/src/console/ds.tsx`. Rules in `docs/UI_GUIDE.md` section 0. Results in `docs/UX_REVIEW.md`.

- Overview rebuilt around "What needs my attention right now?", with a first-run path.
- Investigation split into Understand, Examine evidence, Investigate, Determine impact and Verify recovery.
- Customer overview is drilldowns, no repeated full pages. Server performance no longer embedded.
- Telemetry sources use the shared table and drawer, with Expected log types and quality gaps as views.
- Ingestion shows use against allowance as bars, with trend and contributors in a drawer.
- Topology canvas fills the screen, the inspector opens on selection, and Architecture and Impact switch on one canvas.
- Reports: choose a type, then configure, then read. Printing an investigation includes every step.
- No API or assurance logic changed.
