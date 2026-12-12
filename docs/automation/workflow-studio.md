# Workflow Studio

Visual workflows for diagnosis and internal steps. Decision: [ADR-0009](../decisions/ADR-0009-operational-control-capability-classes.md).

<!-- diagram: automation/workflow-execution -->
```mermaid
%% Purpose: how the workflow runner executes a published version.
flowchart TB
  trig["A person runs it<br/>(or a test run of the draft)"]
  run["workflow_runs row<br/>a copy of the version and limits"]
  claim["Runner claims it<br/>heartbeat; resumes after a restart"]
  next{"Next node<br/>by the graph"}
  diag["Diagnostic: Splunk, AWS read,<br/>allowed command, HTTP read"]
  inter["Internal: targets, problems, sources,<br/>stored AWS data, finding, email"]
  logic["Logic: condition, loop, filter,<br/>transform, Code in a sandbox"]
  appr["Approval: waits for another person"]
  tgt["Per target, at most 10 at once"]
  fin["Summary, steps with input and output,<br/>kept 90 days"]
  no["Nodes that change systems<br/>are refused by the registry"]
  trig --> run --> claim --> next
  next --> diag --> tgt --> next
  next --> inter --> next
  next --> logic --> next
  next --> appr --> next
  next -->|"end, limit or cancel"| fin
  no -.- next
```

<sub>Source: [workflow-execution.mmd](../diagrams/automation/workflow-execution.mmd) · [SVG](../diagrams/automation/workflow-execution.svg)</sub>
<!-- /diagram -->

## 1. What a workflow can do

| Class | Examples | Changes a system? |
|---|---|---|
| Trigger | `trigger.manual`: a person starts it | — |
| Diagnostic | `splunk.search`, `splunk.health`, `aws.cloudwatch`, `aws.instance_status`, `exec.command`, `http.request`, `integration.action` | No |
| Internal | `targets.select`, `opsx.issues`, `opsx.sources`, `opsx.finding`, `aws.resources`, `aws.changes`, `logic.approval`, `notify.email` (only to OpsX users) | Only inside OpsX |
| Logic | `logic.if`, `logic.foreach`, `logic.collect`, `logic.merge`, `data.set`, `data.filter`, `data.transform`, `data.parse`, `data.code`, `output.result` | No |
| Change | — | **Refused:** the registry accepts no node of this class |

So a workflow can find something and ask a person; it can't change a system.

## 2. Building and publishing

Engineers draft and run; publishing, restoring a version, switching on or off and deleting need a SOC lead or admin. A draft is a graph of nodes with typed inputs. It is checked while you edit ([graph.ts](../../server/src/workflows/graph.ts)): at most 200 nodes, no cycles outside a loop, every reference known. Publishing makes a numbered version that never changes. A run keeps a copy of its version and limits, so editing doesn't touch a run in progress.

**Values between steps** use JSONata expressions on the results of earlier steps ([expressions.ts](../../server/src/workflows/expressions.ts)), with time and size limits. `__proto__`, `constructor` and `prototype` are refused.

## 3. Running

The runner is its own container. It claims queued runs, writes a heartbeat, and continues after a restart where the run stopped. A step that was running when the process ended isn't repeated blindly.

| Limit | Default | Range |
|---|---|---|
| Runs at once | 4 | 1 to 20 |
| Targets per run | 200 | 1 to 2,000 |
| Targets at once | 10 | 1 to 50 |
| Output per step | 256 KB | 4 KB to 2 MB |
| One step, one run | 60 s, 15 min | |
| One command | 60 s, 64 KB of output | |
| Splunk search in a step | 60 s, 10,000 rows, 24 h window, 2 at once | |
| Waiting for an approval | 24 h, then it expires | |
| History | 90 days | 7 to 365 |

An admin changes them with `PUT /api/workflows/settings`, which can also switch off workflows, remote commands or Code nodes.

## 4. The Code node

JavaScript in QuickJS compiled to WebAssembly, inside a worker thread ([code.ts](../../server/src/workflows/code.ts)): no network, no files, no Node APIs, 5 seconds, 32 MB, 1 MB in and out. Publishing needs a SOC lead or admin, and an admin can switch Code nodes off.

## 5. Approvals

An approval step stops the run and waits. The person who started the run can't decide it, and there is no override. A rejection needs a reason.

## 6. Limits

- Started by hand only: no schedule, no webhook, no start when a problem opens.
- No change actions and no sub-workflows.
- One runner process.
