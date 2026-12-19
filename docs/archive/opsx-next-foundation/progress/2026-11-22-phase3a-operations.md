# 2026-11-22 · Phase 3a: the operation engine

Status: **built and verified without AWS** (fake EC2 in tests; the real stack with no AWS identity in the smoke test).
No UI yet (3b). Nothing has changed any AWS account: that needs the owner to deploy the Operator roles, and the demo.

## Built

| Area | Delivered |
|---|---|
| `packages/operations` (ported from OpsX v2 `operations/`, with its tests) | Catalog: `ec2.start`, `ec2.stop`, `ec2.reboot`, `ec2.tags`, `ebs.snapshot`, `ec2.create_image` (routine tier) and `ec2.resize` (modify tier), each with input checks, precondition, plan (changes, warnings, cost), retry safety and a read-back. Run semantics unchanged: state-hash precheck, 4xx = refused (nothing happened), no answer = unknown unless retry-safe, success only from the read-back. Split into steps so a workflow runs each durably |
| Policy | deny > approve > allow, no rule = denied; **the D9 matrix as a floor** (production medium = 1 approver, closing old gap G3); environment from the `Environment` tag, no tag = production (owner decision 4); only Engineers request (admin ≠ operator) |
| Schema `0006_operations` | `operations`, `operation_previews` (15 min), `operation_approvals` (requester ≠ approver: CHECK + trigger; append-only), `operation_steps` (append-only), `operation_policies`, `resource_locks`, kill switch on `organizations`, `operator_tiers` on connections; RLS forced on all |
| `OperationWorkflow` (Temporal, queue `opsx-operations`) | approvals (signal, 24 h expiry) → precheck (kill switch, Operator role enabled, policy and approvals re-evaluated with the resource's current tags, lock, state hash) → send once (again only if retry-safe) → read-back until the action's timeout → finish with evidence. Cancel until sent, never after. Paused by the kill switch, it waits durably and continues on resume |
| `worker-operations` container | The only process that assumes Operator roles (`OpsX-Operator-Routine`, `OpsX-Operator-Modify`), with session `opsx-op-<n>` for CloudTrail correlation, writes sent with `maxAttempts: 1`, every call in the ledger |
| API `/operations` | catalog, preview (the worker reads AWS; risk, environment and state hash never come from the browser), request (idempotency key; 202), list, detail (approvals, steps, CloudTrail events of its session), approve / reject / cancel, policies (Security Admin), kill switch (Platform Admin), Operator role templates and check (Tenant Admin) |
| Templates | Operator roles CloudFormation (Region-limited, explicit Deny on `iam:*` for `OpsX-*` and on stopping/changing CloudTrail), demo `t3.micro` (`Environment=lab`, `opsx:test=true`) |
| Runbook | [aws-operations.md](../runbooks/aws-operations.md) |

## Verified

- Unit 98/98 (20 new: catalog, matrix cells, environment rule, run semantics incl. stop → resize → start, drift,
  retry safety, no credentials = nothing sent (failed, not unknown), templates).
- Integration 66/66 (18 new). Worker activities on a real PostgreSQL with a fake EC2: stop → resize → start sent once each
  through the right role and session, evidence once even when finishing twice, lock released; **refused drift**;
  **concurrent lock**; kill switch at precheck and right before sending; policy re-evaluated at precheck; Operator
  role not enabled; approvals (requester refused by the database, disabled approver no longer counts); tenant
  isolation. API: deny recorded, policies only by a Security Admin, Operator role required, honest failure when the job
  service is down, idempotency, own fresh preview only, approver ≠ requester, foreign operations 404, kill switch.
- Smoke 32/32 on a fresh stack (9 new): request accepted (202) → workflow on the operations queue → honest failure at
  the read before acting with no AWS identity, nothing sent, lock released; kill switch holds a request, survives a
  **killed operations worker**, continues on resume, still sends nothing.

## Fixed along the way

- **Evidence verification misread chains longer than 9 events** (Phase 1 bug): `readChainBatch` sorted by the text
  alias of `seq` (1, 10, 2…), so a healthy chain was reported broken. Now sorted numerically, with a regression test.
  Earlier smoke runs had fewer than 10 events per chain, which is why it didn't show.
- The smoke script now removes a stack left by an earlier `KEEP=1` run before starting (its database kept the old
  passwords and failed the next run's migrate step).

## Not yet (honestly)

- No Operations Studio UI (3b); everything above is reachable through the API only.
- MFA re-check, typed resource name and preview re-run for **critical** approvals (D9) aren't built: no Phase 3 action
  is above medium risk.
- Nothing ran against AWS: the demo needs the owner's AWS sign-in, the Operator roles deployed, and the demo instance.
