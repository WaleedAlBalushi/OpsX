# AWS Control Center: changing AWS from OpsX

Design: `docs/CLOUD_OPERATIONS_PLAN.md` · decision: ADR-0010. OpsX reads AWS with its read-only role. To change
anything it needs a **second role per account** (the change role), assumed only by the `operator` container, plus at
least one **operation policy**. Without both, every action is shown as not available.

## What it can do (routine tier)

| Action | On | Risk | Success means (read back from AWS) |
|---|---|---|---|
| Start instance | EC2 instance, stopped | low | state `running` within 10 min |
| Stop instance | EC2 instance, running | medium | state `stopped` within 15 min |
| Reboot instance | EC2 instance, running | medium | running, both status checks passing ≥ 1 min after the request (EC2 has no "last rebooted" field) |
| Add or change tags | EC2 instance, EBS volume | low | every requested tag has the requested value |
| Create snapshot | EBS volume | low | snapshot `completed` within 2 h (crash-consistent; a restore test is the proof it can be recovered) |

Resources tagged `Environment` = `prod` / `production` are one risk level higher. High risk always needs one
approver; critical two. Nobody approves their own request.

## Set up (admin, once per account)

1. **AWS Operations › Global Accounts & Regions › Accounts & access › Control Center › Change connections**: pick the
   account → **Add a change connection**. OpsX shows a trust policy (OpsX's own role + a new random external ID) and a
   permissions policy (`ec2:StartInstances`, `StopInstances`, `RebootInstances`, `CreateTags`, `CreateSnapshot`,
   limited to the account's Regions).
2. In that AWS account: **IAM › Roles › Create role › Custom trust policy** → paste the trust policy → add an inline
   policy with the permissions JSON → name it `OpsX-Operator-Routine`.
   - If OpsX runs in a **different** AWS account, OpsX's own role also needs `sts:AssumeRole` on this role's ARN.
3. Paste the role ARN in OpsX → **Save** → **Test**. The test assumes the role, confirms the account, and asks AWS
   with `DryRun` (nothing changes) whether each action is allowed.
4. **Operation policies**: add at least one, e.g. *Allow · engineer, SOC lead, admin · Start, Tags · lab account ·
   "routine lab work"* and *Needs approval · all roles · environment production · "second pair of eyes"*.

The external ID is stored encrypted and never shown again. Switching a connection off or pausing all operations
(same card) stops new work at once; an operation already sending its request finishes that call.

## Use

Open a resource (Resource 360°) → **Manage** → **Preview**. The preview reads AWS live and shows the current state,
what will change, risk, cost note, warnings and whether approval is needed. Requesting creates an operation; approvers
see it in **Resources & Infrastructure › Operations**. Each step, the before/after and the result go to the
Activity Log, and the CloudTrail call shows as session `opsx-op-<number>` linked to the operation.

## Results

| Result | Meaning |
|---|---|
| Verified | AWS shows the expected state |
| Failed | AWS refused (nothing happened), the resource changed since the preview, the policy no longer allows it, or the read-back shows it didn't happen |
| Result unknown | No clear answer from AWS, or the expected state wasn't seen in time. AWS may have acted: check the resource and the Activity Log. OpsX never retries a reboot |

## Live check (first time, on a throwaway instance)

Create a `t3.micro` for the test only (never the Splunk servers without the owner's OK), let discovery find it,
then: tags → stop → start → reboot → snapshot of its volume. Expect each to end **Verified**, each CloudTrail event to
show `opsx-op-<n>`, and the Activity Log to hold request, result and the matching AWS call. Terminate the instance
and delete the snapshot by hand afterwards (OpsX has no delete action).
