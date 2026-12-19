# 2026-11-07 · Workflow Studio, Phase 1 · milestones 1–2 (engine + Studio)

Design: `docs/WORKFLOW_STUDIO_DESIGN.md`, ADR-0009 (accepted).

## Built
- **Engine** (`server/src/workflows/`): node contract and registry (`types.ts`, `registry.ts`; class `change` refused
  until ADR-0010), reference-only expressions (`expressions.ts`), graph validation and order (`graph.ts`), target &
  capability registry over existing tables (`targets.ts`), execution engine (`engine.ts`: one branch per target,
  active-port routing, timeouts, retries for retry-safe nodes, per-step checkpoints, resume after restart, partial
  results), safe Splunk searches (`spl.ts`).
- **Runner**: `workflow-runner` container (`server/src/workflow-runner.ts`), claims runs with `SKIP LOCKED`, heartbeat,
  takes over runs whose runner died, kill switch, 90-day retention. The assurance worker is untouched.
- **Nodes (Phase 1)**: Manual run · If / Else · Set values · Filter list · Merge · Set result · Source condition
  (OpsX) · Open issues (OpsX) · Create finding · Slack message · Splunk search · Splunk health · CloudWatch metric ·
  EC2 status checks.
- **API**: `/api/workflows` (catalog, targets, preview, CRUD, duplicate, publish, restore, enable/disable, runs),
  `/api/workflow-runs/:id` (+ cancel), `/api/workflows/settings` (admin: kill switch and limits). Roles: engineers
  create, edit, test and run; SOC leads and admins publish, enable, disable, delete; admins change settings.
- **Run modes**: Dry run (checks, resolves targets, asks nodes what they'd do; reads nothing), Test run (the draft
  on real data; findings and messages skipped), Run now (the published version). Overrides of targets and parameters
  apply to that run only. Every run stores its own copy of the definition.
- **Studio** (`/workflows`): library (search, status filter, folders, duplicate, delete), React Flow canvas (palette,
  drag, connect, pan, zoom, fit, minimap, tidy layout, run results drawn on nodes and edges), inspector (node form
  from the node's fields, errors / retries / timeout, workflow name, targets, parameters, versions, enable /
  disable), Run dialog, run history (runs → targets → steps with output, evidence, errors, findings).
- New dependency: `@xyflow/react` 12.12.0 (MIT, 2026-09-24), `npm audit`: 0 findings.

## Checked (throwaway stack + temporary local Splunk with generated test events)
- Server tests 317/317 (13 new: expressions, validation, ADR-0009 class guard, safe-search layers with a parser
  that behaves like Splunk's), web tests 13/13, builds OK.
- Dry run → Test run of "Splunk host coverage": real search (4 hosts), real health (yellow, IOWait), True branch
  taken, False skipped.
- "Host reporting check" on all 4 hosts of a customer (3 OK, 1 warning from the real stopped log type), then the
  same workflow on one host via a run-only override.
- Real Splunk parser refused `collect` hidden in a subsearch before anything ran.
- Runner killed mid-run (14 steps done): the restarted runner resumed after the 90 s heartbeat and finished with the
  same result.
- A workflow built only through the UI (Create → Add node → drag connections → target → Save → Test run) ran and
  read real Splunk health.
- Assurance worker: no failed jobs; its slower cycles didn't coincide with workflow runs (they followed the test
  Splunk's own IOWait slowdown).

## Not yet
AWS nodes not run against the Stockholm lab from a workflow (their reads are the ones already validated there);
schedules, webhooks, loops, sub-workflows and approvals are Phase 2–3.
