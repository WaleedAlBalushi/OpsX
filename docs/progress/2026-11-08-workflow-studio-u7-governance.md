# 2026-11-08 · Workflow Studio U7: policies and approvals

Sixth step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in §11).

## What changed
- Migration `202611181000_workflow_governance.sql`: run status `waiting`, step status `waiting`, `min_role` and
  `needs_approval` on `command_rules` and `integration_packages`, `workflow_approvals`.
- `server/src/workflows/approvals.ts` (request, wait, requeue, expire), `approvals.controller.ts` (decide one / all of a
  run, activity, policies); engine: a waiting step stops its path, items keep running, the run ends `waiting` and
  resumes from checkpoints; runner expires requests; cancel closes them.
- Policies enforced in Remote command (`execution/run.ts`) and Integration action (`nodes/http.ts`); node
  `logic.approval` (`nodes/approval.ts`). Limit `approvalHours` (1–168, default 24).
- Pages: Approvals & activity (`/workflows/activity`); policy controls on Allowed commands and API integrations;
  waiting runs and steps in the run history.

## Verified (throwaway stack, two throwaway SSH servers, a throwaway SOC lead user; test data only)
- "Uptime" set to each use approved: the run paused on both servers (two requests with the exact command and server);
  the admin who started it got "another SOC lead or admin decides"; reject without a note refused; the SOC lead
  approved both at once; the run resumed and completed, each step recording who approved and the note.
- "OS release" set to admins only: in a run the SOC lead started, it failed on both servers with the reason; the
  approved uptime steps of that run had run.
- Wait for approval node: rejected → "Rejected by Lea (SOC lead): Not this week"; expired (expiry moved into the past
  on the throwaway database) → "Nobody approved it within 24 h"; cancelled while waiting → run cancelled, request
  closed, step skipped.
- Server 348 tests, web 13, builds clean; Approvals & activity, Allowed commands and API integrations without errors
  or sideways scrolling at 390 and 1440 px.

## Notes
- Approval requests are shown in OpsX only; email / Slack notification of a waiting run comes with Phase 2 triggers.
