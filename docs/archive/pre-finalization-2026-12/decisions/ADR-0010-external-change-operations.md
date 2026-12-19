# ADR-0010: External Change Operations

**Status:** Accepted (owner, 2026-11-16)
**Date:** 2026-11-16
**Amends:** ADR-0009 (lifts the class 3 ban under the rules below)
**Design:** `docs/CLOUD_OPERATIONS_PLAN.md`

## Context

ADR-0009 allows diagnostic and internal operations and forbids class 3 (external change) until this decision. The
owner now wants OpsX to manage, back up, clone, recover and migrate infrastructure, starting with AWS, and to keep a
unified Activity Log of every action, whether it went through OpsX or not.

## Decision

Class 3 operations are allowed **only** under all of these rules:

1. **Separate identity.** Changes use *change connections* (`aws_change`): one IAM role per account and tier. They
   are assumed only by a separate `operator` process, with an external ID and a session name equal to the operation
   id. The read-only collector role and the execution connections are never widened or reused for changes.
2. **Catalog only.** Each supported action is a typed catalog entry with inputs, preconditions, risk, IAM actions,
   a verification read and a cost note. No generic API call, no free shell, and no workflow node that bypasses the
   catalog.
3. **Authorize, then approve.** A policy decides deny / allow / allow after approval from the OpsX role, customer,
   account, Region, resource type, environment and risk. The default is deny. Critical actions need two approvers
   (never the requester), MFA at approval, typed confirmation and a fresh preview.
4. **Verify the result.** Success means the read-back shows the expected state. An accepted API call alone is not
   success. Results are `succeeded`, `failed`, `partial` or `unknown`.
5. **Audit everything.** Every request, decision, step and result goes into the append-only, hash-chained Activity
   Log, correlated with CloudTrail.
6. **Isolation.** Monitoring, assurance checks and evidence collection never depend on the operator. A failed or
   long operation never stops monitoring.
7. **Off by default.** No change connection exists after install. An admin creates each one, and a kill switch
   pauses all operations.
8. **No automatic destructive action.** Nothing changes infrastructure because a health check failed. Automatic
   failover is only for plans that are explicitly configured and tested.

## Consequences

- `run.change` becomes a real permission, given by policy and never by role alone.
- The README "Read-only" wording changes to: monitoring is read-only; changes run only through authorized,
  verified, audited operations.
- Each phase in the plan gets its own security review before it is pushed.

## Revisit When

A second provider (Azure, GCP, VMware) is added, or an action needs to run without a person in the loop.
