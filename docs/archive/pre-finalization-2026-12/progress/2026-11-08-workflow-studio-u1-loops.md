# 2026-11-08 · Workflow Studio U1: lists and loops

First step of the universal-actions plan (`docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md`). Any existing node can now run
on one, many or a dynamically selected set of targets inside one workflow, with each target's result kept apart and
combined at the end.

## What changed
- New nodes: **Select targets**, **For each**, **Collect** (`server/src/workflows/nodes/loops.ts`).
- Loop rules in `graph.ts` (`loopBody`, `loops`, validation messages); per-item execution in `engine.ts`.
- `workflow_steps` keyed by item as well (`server/migrations/202611141000_workflow_loops.sql`).
- Run summary has `items` / `itemsFailed`; some failed items = Partly failed.
- Studio: items under their For each in run history, item counts on the canvas, item totals in the run list.

## Verified (throwaway stack `opsx-v2-ui` + temporary Splunk `opsx-v2-check-splunk`, test data only)
Workflow: Select targets (hosts that can search Splunk) → For each (2 at a time) → If firewall → forbidden search
(`collect`, on purpose) / else Splunk count over 24 h → If > 0 → Set result → Collect → summary.
- Dry run: real list of 4 hosts; each item checked; the forbidden search refused by the allow-list in every item.
- Test run #10: **Partly failed**, 3 hosts with real counts (2858, 2846, 2601 events), `lab-fw01` failed alone with
  "Refused (allow-list): collect"; the others continued; summary "3 ok, 0 silent, 1 failed of 4"; 2 items at a time.
- Server 321 tests, web 13 tests, both builds clean; Studio page no console errors.

## Not verified
- Resume in the middle of a loop after a runner restart (designed, not exercised).
