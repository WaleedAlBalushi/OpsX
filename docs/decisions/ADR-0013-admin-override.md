# ADR-0013: Admin Override for an admin's own operations in permitted environments

Status: Accepted (29 Nov 2026, owner request). Amends the "nobody approves their own request" rule of ADR-0010/0011/0012
for one narrow, recorded case. The approval system stays on everywhere.

## Why

A single platform admin testing in the lab had to create a second account just to approve their own lab operations.
That account adds no real separation of duties; it hides who decided.

## Decision

Roles are unchanged: **Viewer** reads only. **Engineer** requests, never approves. **SOC Lead** approves other people's
requests. **Admin** approves other people's requests and, in addition, may use an **Admin Override** on **their own**
request when all of these hold:

1. The operation is waiting for approval (the policy still decided "approve"; Override never skips a deny).
2. The requester is the admin using it (Override is never used on someone else's request; that's a normal approval).
3. The risk isn't **critical** (critical always needs two independent approvers with MFA).
4. The target's environment is known and is in the **permitted list**: `operation_settings.override_environments`,
   default `{lab}`, settable by an admin to any of staging / test / lab. **Production can never be added** (database
   check). AWS targets: their `Environment`/`env` tag (no tag = unknown = not permitted). Splunk service: its control
   set-up's environment. Splunk macros: the Search studio access environment.
5. The admin confirms explicitly and gives a reason (at least 10 characters).

**Recorded as an override, not an approval.** `operation_approvals.decision = 'override'` with the environment it was
judged on. It never counts as an approval (`approvals` stays 0). Audit `operation.admin_override` (admin, target,
action, environment, reason, time). The operator's outcome audit says `authorization: admin_override`. The drawer,
Changes › Operations and the Splunk Control history label it "Admin Override".

**Checked three times.** In the API; by the database trigger (admin role, own operation, not critical, environment
permitted and not production, reason present; a normal approval of one's own request is still refused); and by the
operator right before it acts. If the environment changed since the override (say the set-up now says production),
the operator refuses and the request needs an independent approver.

**Nothing else is relaxed.** The state-hash precheck, typed server-name confirmation, change requests for production,
one-operation-per-target, read-back verification and "unknown when in doubt" all stay. Workflow approvals and change
request decisions keep strict separation; they are not covered here.

**Search studio library (ADR-0012).** An admin may approve their own search version with an override (reason
required, recorded as `approved_override`). Such a version runs on several Splunks only when every target's Search
studio environment is in the permitted list. Otherwise a SOC lead or another admin approves it.

## Consequences

One admin can test the whole lab flow alone, and every self-authorized action is visible as such. Production and
critical work still needs a second person. Owner changes to the permitted list are audited (`operation.override_settings`).
