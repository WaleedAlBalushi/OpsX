# Decisions (dated; newest first)

| Date | Decision | By | Rejected alternatives |
|---|---|---|---|
| 2026-11-23 | Run Gate 0 + four clickable prototypes before any new feature; `main` untouched; no deploy or AWS change; rebuild branch recommended only after the comparison | Owner | Continue Phase 4b/4d directly |
| 2026-11-23 | The real OpsX runs on the owner's AWS server; updates reach it by `git pull` there | Owner (stated) | — |
| 2026-11-22 | `opsx-next` code is pushed as a branch of `WaleedAlBalushi/OpsX`, not a separate repository | Owner | New `OpsX-Next` repository |
| 2026-11-22 | Phase 0 design D1–D15 approved (Temporal, Go agent, Drizzle, shadcn, PostgreSQL RLS) | Owner | pg-boss; one global role; hand-written CSS |
| 2026-11-10 | (in `main`) Tailwind and UI libraries rejected for `main` | Earlier session | Reversed for the rebuild by the 2026-11-22 approval of shadcn/ui |

Template for a new row: date · what was decided · who · what was rejected and why.
