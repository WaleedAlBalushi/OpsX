# Operations: changing infrastructure

The one way OpsX changes anything: AWS resources, a Splunk service, a Splunk macro or a configuration file. Decisions: [ADR-0010](../decisions/ADR-0010-external-change-operations.md), [ADR-0011](../decisions/ADR-0011-splunk-service-control.md), [ADR-0013](../decisions/ADR-0013-admin-override.md).

## 1. States

<!-- diagram: automation/operation-lifecycle -->
```mermaid
%% Purpose: the states of one operation (AWS or Splunk).
stateDiagram-v2
  state "Waiting for approval" as wait
  state "Queued" as queued
  state "Prechecking" as pre
  state "Executing" as exec
  state "Verifying" as ver
  state "Succeeded" as ok
  state "Failed" as failed
  state "Unknown" as unknown
  state "Rejected, cancelled or expired" as ended
  [*] --> wait: policy or risk needs a person
  [*] --> queued: policy allows it directly
  wait --> queued: enough approvals
  wait --> ended: rejected, cancelled, too old
  queued --> pre: operator claims it
  pre --> failed: state changed, policy or set-up no longer fits
  pre --> exec: everything still true
  exec --> ver: request accepted
  exec --> failed: refused: nothing happened
  ver --> ok: expected state read back
  ver --> failed: clearly didn't happen
  ver --> unknown: can't be told
```

<sub>Source: [operation-lifecycle.mmd](../diagrams/automation/operation-lifecycle.mmd) · [SVG](../diagrams/automation/operation-lifecycle.svg)</sub>
<!-- /diagram -->

**Succeeded means seen.** An accepted request isn't success. If OpsX can't tell whether something happened, the answer is *unknown*, and a person looks.

## 2. The catalog

Every action is one typed entry: inputs, preconditions, risk, the IAM actions it needs, how to read the result back, a cost note ([catalog.ts](../../server/src/operations/catalog.ts)). There is no "call any API" action. The list for AWS is in [aws.md](../integrations/aws.md#8-operations).

| Splunk action | Risk | In production |
|---|---|---|
| Start | medium | high, 1 approver |
| Restart, stop | high | critical, 2 approvers and a change request |
| Macro create, change, enable, disable | always approved | one level higher |
| Configuration apply, roll back | always approved | one level higher |

### What a page offers

`GET /api/aws/operations/catalog?resourceRow=…` answers for one person and one resource: every action with its risk, and in `unavailable` the one reason it can't be requested now, or null. With `live=1` an instance's state is read from AWS first. Pages show that sentence and decide nothing themselves ([policy.ts](../../server/src/operations/policy.ts), `unavailable`).

<!-- diagram: automation/instance-power -->
```mermaid
%% Purpose: which power action an EC2 instance's page offers, and why it may not.
flowchart TB
  open(["An engineer opens the instance's page"])
  live["OpsX reads the state from AWS now<br/>read-only; stored state if AWS doesn't answer"]
  self{"Does OpsX itself<br/>run on it?"}
  can{"Change role, policy,<br/>not paused?"}
  state{"State"}
  no["Buttons off, with the one reason<br/>and who can change it"]
  wait["No buttons<br/>the state is read every 5 seconds"]
  start["Start"]
  stop["Stop · Reboot<br/>always need an approver"]
  pre["Preview, approval, one write, read-back<br/>as for every operation; the page follows the new state"]
  open --> live --> self
  self -->|"yes: stop, reboot"| no
  self -->|"no"| can
  can -->|"no"| no
  can -->|"yes"| state
  state -->|"stopped"| start
  state -->|"running"| stop
  state -->|"starting, stopping"| wait
  start --> pre
  stop --> pre
  classDef change fill:#fdeceb,stroke:#b42318
  classDef trust fill:#fff6e0,stroke:#c98a00
  class start,stop change
  class self,can trust
```

<sub>Source: [instance-power.mmd](../diagrams/automation/instance-power.mmd) · [SVG](../diagrams/automation/instance-power.svg)</sub>
<!-- /diagram -->

The order of the reasons: OpsX's own server, paused, no or switched-off change role, policy, state. This is comfort; the preview and the request check everything again.

## 3. Who may, and who must approve

[policy.ts](../../server/src/operations/policy.ts) answers with the rules an admin wrote:

```
no rule matches          → denied
a deny rule matches      → denied
an approve rule matches  → needs approval
an allow rule matches    → allowed, unless the risk says otherwise
```

Floors nobody can lower: high risk needs one approver, critical two. Tags, stop, reboot, Splunk stop and restart, macros and configuration always need one.

A rule can be limited by role, action, account, Region, customer, resource type, environment and single resource. Whose a resource is follows [the same rule as its page](../integrations/aws.md#5-whose-is-it), so a rule for a customer covers exactly what the page shows as theirs.

**OpsX's own server** can't be stopped, rebooted or resized, by any rule or role. OpsX recognises it in two ways: by the instance's own sign-in to AWS, and by what `opsxctl start` noted from the instance's metadata (`OPSX_HOST_INSTANCE`).

## 4. Before it runs

The operator checks everything again ([operator.ts](../../server/src/operator.ts)): the requester's role, the policy, the set-up, an override's validity, and the **state hash**. If the target changed since the preview, nothing is done: the approval was for another situation.

## 5. Running

- A write is sent **once**. It is repeated only for actions that can't do more the second time.
- AWS writes use a role session named `opsx-op-<number>`, so CloudTrail shows which approval each call belongs to.
- One operation per target at a time.
- After a restart of OpsX, an operation that was executing is only **read back**, never run again.

## 6. Admin Override

An admin may authorize their own operation if all of this is true: the environment is permitted (`lab` by default, never production), the risk isn't critical, they give a reason. It is stored as `override`, not as an approval. The API, a database trigger and the operator each check it.

## 7. Stopping everything

`POST /api/aws/operations/settings` with `{"paused": true, "note": "…"}`, or the switch on *Operations queue*, stops new executions and connection steps. What already runs is finished and read back.

## 8. Templates and clone plans

From a discovered VPC OpsX writes a CloudFormation template ([templates.ts](../../server/src/operations/templates.ts)). What can't be expressed safely is listed as manual work. A clone plan orders the steps: image, copy, share, change set, deploy, checks. Each step that changes something is its own approved operation. This recreates infrastructure, not data.

## 9. Limits

- No scheduled operations: a person starts each one.
- No automatic rollback of an AWS change; the preview says how to undo it.
- CloudFormation only for stacks whose name starts with `opsx-`.
