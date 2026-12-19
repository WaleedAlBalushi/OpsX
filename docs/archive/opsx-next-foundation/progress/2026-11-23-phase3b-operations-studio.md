# 2026-11-23 · Phase 3b: Operations Studio (UI)

Status: **built and checked in the browser on a throwaway stack** (labelled fixtures, no AWS). Nothing has changed any
AWS account.

## Built

| Where | Delivered |
|---|---|
| **Operations Studio** (`/operations`) | KPIs (waiting for you, in progress, verified in 24 h, not done in 24 h: only a read-back counts as done); kill-switch banner while paused; tabs **Needs my approval** (opens there when something waits for you), **In progress**, **History**, **Policies** |
| **One operation** (`/operations/:id`) | Five-step progress taken from what the workflow recorded: requested → approved (or not needed) → prechecked → sent once → verified by read-back, each *done / now / stopped here / not reached / skipped*; what stopped it; the change (now → after, warnings, cost) and input; authorization (rule, environment and why, every decision with its note); before / after (read-back); step log; the AWS API calls of its session `opsx-op-<n>`; raw evidence. Approve / reject with a recorded note (only for someone else's request, once); cancel until sent. Refreshes every 3 s while open |
| **Change a resource** (resource page → *Change…*) | Actions for that resource type with their risk; fields drawn from the catalog (text, number, yes/no, tags); **Preview** = OpsX reads the resource now; shows the change, warnings, cost, risk, environment and its reason, and who must agree (or why it's not allowed); *Request* is disabled while the Operator role isn't enabled. One idempotency key per preview |
| **Policies** (Security Admin) | Table of allow / needs-approval / deny rules with what they apply to; add (customer, effect, action, environment, why) and remove, both recorded |
| **Kill switch** (Administration, Platform Admin) | Pause all operations with a recorded reason; resume |
| **Operator roles** (connection → Setup) | Each tier's role, enabled / off / check failed (with AWS's error); *Check and save* assumes each chosen role once and enables exactly those that pass; CloudFormation for the roles and the demo instance template to copy or download |

## Fixed along the way

- The workflow now re-reads approvals every 5 minutes as well as on the signal, so an approval recorded while the job
  service was unreachable is never lost until expiry.
- The detail page no longer offers a second decision to someone who already decided (API `can.approve`).
- Resource rows carry `tenant_id` (needed for the *Change…* permission check).

## Verified

- Type checks for every package and app; unit 98/98; integration 66/66 (new assertion: no second decision offered).
- Smoke 32/32, twice; the second run started from a stack left by `KEEP=1`, which proves the smoke script's clean-up.
- Browser (throwaway stack, fixtures labelled "(fixture)"): Studio home and every tab, a verified change, a failed
  one (stopped at precheck, nothing sent), approving someone else's request, the change dialog through to a preview
  (the real preview was honestly refused: "Run the connection doctor first"; the preview screen was then rendered from
  a recorded response in that tab only, and nothing was requested), kill switch, Operator roles card; at desktop and
  phone width (fixed: the tab bar overlapped the table when it wrapped).

## Not yet

- 3c: Security & IAM read views, topology, and the CloudTrail ↔ operation link on the Activity page.
- The Command Center doesn't yet show "approvals waiting".
- The live demo (needs the owner's AWS sign-in, the Operator roles and the demo instance).
