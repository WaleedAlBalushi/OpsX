# Phase 3 · Unified management: short design review

Progress: **3a built** (operation engine, API, workers, templates; [note](progress/2026-11-22-phase3a-operations.md)),
**3b built** (Operations Studio UI; [note](progress/2026-11-23-phase3b-operations-studio.md)), **3c built** (Security &
IAM, topology; [note](progress/2026-11-23-phase3c-security-topology.md)). Left: the demo on the lab account.

Status: **approved 2026-11-22.** Builds on D9 (roles, approval matrix, AWS identities), D2 §3.2 (operation flow)
and the old OpsX operation engine (ADR-0010), which is ported, not rewritten.

Owner decisions: (1) change roles in Phase 3 = **T1 routine + instance resize** only; (2) demo target = a throwaway
`t3.micro` from a CloudFormation template OpsX generates (tagged `opsx:test=true`, `Environment=lab`); the owner deploys
and deletes the stack, OpsX never creates or deletes instances in Phase 3; (3) **some changes need approval, others are
only recorded; every change is recorded** as evidence; which is which follows the D9 §2 matrix as a floor, raised by
policy rules; the second user for approvals is settled at demo time; (4) environment = tag `Environment` /
`environment`: `prod`, `production` → production; `dev`, `test`, `lab`, `staging`, `sandbox` → non-production; missing
or anything else → production.

**Acceptance (D12):** one complete authorized change on a throwaway `t3.micro` (stop → resize → start) with
approval, read-back verification and CloudTrail correlation; refused-drift and concurrent-lock cases shown.

Phase 3 is the first phase that **changes AWS**. Until 3a is built and tested, nothing in OpsX Next can write to any
account. Even then, a change runs only after: an Operator role the owner deployed, a matching policy, the approvals the
matrix requires, a precheck against the previewed state, and the kill switch being off.

## Milestones

| | Builds | Done when (real proof) |
|---|---|---|
| **3a** Operation engine | `packages/operations`: catalog ported from OpsX v2 (start, stop, reboot, tags, EBS snapshot, create image = T1 routine; resize = T2 modify), `Ec2Port` with fake for tests, `runOperation` / `verifyOperation` semantics (state-hash precheck, 4xx = refused, no answer = unknown, retry only if `retrySafe`, read-back decides). `OperationWorkflow` on Temporal (queue `opsx-operations`, new `worker-operations` container: the only one that can assume Operator roles; session name `opsx-op-<n>`). Schema: `operation_requests`, `approvals`, `operation_steps`, `operation_policies`, `resource_locks`, `kill_switch`. Policy engine (deny > approve > allow) + **approval matrix D9 §2 as a floor** (no environment tag = production; requester ≠ approver enforced in the database). Operator role templates T1/T2 with the explicit Deny on `iam:*` for `OpsX-*` and on CloudTrail stop/delete/update | Unit: ported operation tests + matrix, separation of duties, drift, lock, kill switch. Integration: two tenants, engineer requests, approver approves, foreign IDs 404, self-approval refused. Workflow: worker killed during verify resumes and finishes |
| **3b** Operations Studio | Stepper: select → action → current state → preview diff → impact and cost → authorization → approval → live progress → verification → evidence. Approvals inbox (Command Center KPI "approvals waiting"), kill switch in Administration, policies page for Security Admins. "Request change" from the resource page and Explorer | Browser check at desktop and phone width; every state handled |
| **3c** Security & IAM, topology | Read views ported from OpsX v2 (`collectors/security.ts`, `exposure.ts`, `topology.ts`): IAM roles/users/policies and trust, internet exposure citing the configuration, topology drawn only from discovered links (unknown stays unknown). CloudTrail correlation: each operation lists the CloudTrail events with its session name | Exposure cases from the ported tests; an operation shows its own CloudTrail events |
| **Demo** | On the lab account, after the owner deploys the Operator roles: stop → resize → start a throwaway `t3.micro`, plus the refused-drift and concurrent-lock cases | Evidence export of the whole run |

## Ported from old OpsX (with tests)

`operations/types.ts`, `catalog.ts` (T1 actions), `actions-modify.ts` (`ec2.resize` only in 3a), `run.ts`,
`policy.ts`, `aws-port.ts` (EC2 part), `operations.test.ts`. Changes: tenant context on every write, Temporal instead
of the DB-claim loop, environment floor (closes gap G3: a production reboot ran with 0 approvals), per-resource lock,
kill switch checked at precheck and before each AWS call, ledger on the operator client too. Not ported in Phase 3:
volume attach/detach, security-group rules, recovery and CloudFormation actions (T3, later phases).

## Facts found

- The old engine's approval floor ignores the environment (D1 G3); the matrix in D9 §2 fixes it.
- The Phase 2 live check hasn't run yet (needs the owner's AWS SSO sign-in). 3a–3c are built and tested without AWS;
  only the demo needs the lab account.
- D9 says a platform admin can't approve or execute unless also bound as Approver/Engineer, and requester ≠ approver.
  The demo therefore needs **two OpsX users**.
