# 2026-11-08 · Change Management C4: verification after the work

Plan: `docs/CHANGE_MANAGEMENT_PLAN.md` C4. OpsX executes nothing; it checks what it can from evidence it records anyway.

## What changed
- Migration `202611221000_change_verification.sql`: `verification` (chosen conditions), `verify_hours` (deadline,
  default 24 h), `verification_result`, `verified_at`; evidence kind `verification`.
- `server/src/assurance/change-verify.ts` and worker job `change-verification` (every minute). Conditions:
  **checks of the affected resources healthy for N minutes** (results after the work only, counted from the last
  problem, newest result ≤ 15 min old: no data is never healthy), **the linked issue recovers**, **no new problem on
  those checks for H hours** (fails at once when one opens), **Splunk health healthy again** (a health report read
  after the work). All met → Verified; one failed, or not met by the deadline → Verification failed, with the reason.
  Each outcome adds a frozen evidence item and a timeline entry by "OpsX". Recording the work again
  (Verification failed → Implemented) starts a new evaluation.
- A change with no condition is never marked verified by OpsX; it is closed, and the track shows "not verified".
- Request form: "What OpsX checks afterwards" (conditions use the checks of the chosen resources) and the deadline;
  change page: "Verification by OpsX" with each condition met / not met / waiting and why.

## Verified (throwaway stack + temporary Splunk with a live test feed)
Three changes implemented: "healthy 5 min + no new problem 1 h" waited ("healthy for 1 of 5 min"), "issue recovers"
without a linked issue failed at once ("No linked issue to recover"), "no conditions" stayed Implemented. A fourth
("healthy 5 min" only) became Verified by OpsX (see the screenshots). Unit tests for the decision and the healthy-time
rule (stale results, results before the work, a problem in between). One bug found and fixed: a status parameter
typed two ways stopped the job; each change is now evaluated on its own so one can't stop the others.

## Note
OpsX keeps check results 30 days (existing cleanup); evidence of an older period says so.
