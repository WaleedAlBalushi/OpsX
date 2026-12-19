# 2026-11-08 · Workflow Studio U2: expressions, Transform, Parse text

Second step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in its §7).

## What changed
- `{{= expression }}` in any field (JSONata 2.2.2, pinned; 1 s / depth 500 per evaluation) — `server/src/workflows/expressions.ts`.
- Transform and Parse text nodes — `server/src/workflows/nodes/data.ts`; parser worker — `server/src/workflows/parse.ts`.
- Engine: settings filled in inside the step, so a bad expression fails that step only; `raw` fields; nodes get the scope.
- Validation: expression syntax and patterns checked when saving.
- Studio: ƒ on fields that take expressions, code boxes for JSONata, multi-line help, node summaries.

## Verified (throwaway stack + temporary Splunk, test data only)
- Test run #12: For each over 4 hosts → Collect → Transform sorted them by events (2805, 2778, 2692, 252x) → message
  computed with `{{= }}`: "Busiest lab-db01 (2805), quietest lab-web01; 2 above 2700; splunkd INFO Metrics"; a real
  splunkd line parsed with `(?<level>…)\s+(?<component>\S+)`; a step with `$number("abc")` failed alone with
  "Unable to cast value to a number" and the run continued (onError continue).
- Unit tests: runaway recursion stopped at the time limit, deep recursion at the depth limit, `constructor` /
  `__proto__` read nothing, one-pass rule, all parse modes, `^(a+)+$` stopped by the worker timeout.
- Server 331 tests, web 13, both builds clean; Studio pages without console errors at 1440 and 390 px.

## Notes
- A run whose only branch has a failed step set to "continue" still shows Failed (existing Phase 1 rule).
- `npm audit` shows older body-parser / multer / qs advisories (not from JSONata); proposed as a separate task.
