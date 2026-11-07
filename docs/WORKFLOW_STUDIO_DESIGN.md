# Workflow Studio: architecture proposal

**Status:** approved 2026-11-07 with ADR-0009 (Accepted). Phase 1 milestones 1–2 (engine, runner, Studio) built on `rebuild/v2`; see `progress/2026-11-07-workflow-studio-phase1.md`. Library and licence facts were checked on
2026-11-07 (sources at the end).

## 0. Direction: operational control, not unrestricted change

OpsX becomes a **SOC Engineering Operational Control Platform**: it interacts deeply with every authorized environment
to collect information, investigate, run diagnostic checks, analyze configuration and automate operational work.
"Read-only" stops meaning passive monitoring: it means **OpsX doesn't change customer systems unless a separately
approved capability allows it**. Every operation belongs to one of three classes:

| Class | What it covers | Examples | Default |
|---|---|---|---|
| **1 · Diagnostic** | Read information, run searches, run approved diagnostic commands, inspect configuration, collect evidence | Splunk search, AWS Describe / CloudWatch, `systemctl status`, `df -h`, `journalctl -u splunkd -n 200`, an API GET | Allowed for authorized resources, with limits, timeouts and audit (diagnostics can also cost performance) |
| **2 · Internal** | Act inside OpsX only | Create a finding, save evidence, build a report, send a notification on a configured channel, manage workflows | Allowed by OpsX role |
| **3 · External change** | Change a customer or third-party system | Restart a service, change a configuration, deploy, delete a resource | **Off.** Designed for, never built without its own architecture decision (ADR-0010) and security review |

Mandatory monitoring and built-in System Playbooks stay exactly as they are: read-only, automatic, independent of
Workflow Studio.

This replaces the absolute wording of `README.md` ("Read-only. OpsX never changes a customer system") and ADR-0004
("no remediation/write actions"). **ADR-0009** records it: the monitoring core stays strictly read-only for good;
Workflow Studio may run class 1 and class 2 operations; class 3 needs ADR-0010. README is updated when ADR-0009 is
accepted.

## 1. Two systems

| | System Playbooks (exist today) | Custom Workflows (new) |
|---|---|---|
| Who defines them | OpsX code | Engineers, in the Studio |
| When they run | Automatically, from checks and investigations | Manually, on a schedule, or on an event |
| Editable | No (core logic fixed) | Yes, versioned |
| Runs in | The assurance worker | A separate **workflow runner** |
| Classes | Diagnostic only (fixed, read-only reads) | Diagnostic and internal; external change only after ADR-0010 |

They share evidence, resources and connections. A custom workflow can never stop, delay or alter a mandatory check:
different process, different queue, its own limits.

## 2. Reuse instead of duplicate

| Needed for the Studio | Already in OpsX | How it is reused |
|---|---|---|
| Credentials | `connections` + `secrets` (sealed with the master key), Connection Doctor | Nodes reference a connection by ID. No credential ever enters a workflow definition, an output or a log |
| Splunk access | `connectors/splunk-reads.ts` (bounded, read-only searches, pinned certificates) | Splunk nodes call these reads; free-form searches get extra bounds (§11) |
| AWS access | `server/src/aws/` (default chain or assumed role, read-only reads, DryRun permission checks) | AWS nodes call the same reads; the doctor result says which actions are available |
| Targets | customers, Splunk connections, sources (host / index / sourcetype), AWS instances and volumes, recorded topology components | The Target Registry indexes these; no second inventory |
| Findings and evidence | `issues`, `situations`, `discovered_facts`, delivery proofs | "Create finding" writes a normal issue with a `workflow` origin; "Save evidence" stores a signed run record |
| Notifications | `notify.ts` (Slack, email) | Notify node |
| Human approval | Change approvals (`changes.controller.ts`: approve / reject / request changes) | Approval node creates an approval request, and the run waits |
| Roles and audit | `@Roles()`, `X-OpsX-Request`, `audit()` | Same guards, with new permissions (§11) |
| Worker pattern | `worker.ts` job loop, Postgres as the system of record (ADR-0002) | The runner follows the same pattern, as its own container |
| Canvas | `topology/Canvas.tsx` (pan, zoom, fit) | Kept for topology. The editor uses React Flow (§12) because it needs ports, edge drawing and editing |
| Design language | Signal Deck (`console/deck.tsx`) | Library, inspector and history use it |

## 3. Components

```mermaid
flowchart LR
  ED[Visual editor<br/>React Flow] -->|definition JSON| REG[(Workflow registry<br/>workflows, versions)]
  SCH[Scheduler & events<br/>cron, webhooks, OpsX outbox] -->|enqueue run| Q[(Run queue<br/>Postgres SKIP LOCKED)]
  ED -->|Run now / Dry run| Q
  Q --> RUN[Workflow runner<br/>separate container]
  RUN -->|resolve| TCR[Target & capability registry]
  RUN -->|class 1 and 2 actions| AD[Adapters<br/>OpsX, Splunk, AWS, HTTP, notify]
  RUN -.->|class 1 commands, later| EX[Execution adapters<br/>SSH, AWS SSM, agent]
  AD --> CONN[(connections + secrets)]
  EX --> CONN
  RUN -->|checkpoint each step| HIST[(Runs, steps, outputs)]
  HIST --> UI[History & evidence]
  WK[Assurance worker<br/>unchanged] -.->|never shares queue or limits| RUN
```

Nothing here depends on where OpsX runs. Every adapter takes its identity from a connection (AWS default chain or
assumed role, Splunk token, SSH key, API key), so the same workflows work on AWS, on-premises or hybrid. Where OpsX
can't reach a network (on-premises behind a firewall), the **agent** model (§8.1) reaches out instead.

## 4. Workflow definition (stored as JSON, versioned)

```jsonc
{
  "schema": 1,
  "params": [{ "name": "cpuLimit", "type": "number", "default": 85 }],
  "targets": { "mode": "filter", "type": "aws_instance", "where": { "customer": "<id>", "region": "eu-north-1", "tags.Role": "splunk" } },
  "nodes": [
    { "id": "t1", "type": "trigger.manual@1" },
    { "id": "cpu", "type": "aws.cloudwatch.metric@1", "config": { "metric": "cpu", "window": "15m" } },
    { "id": "if1", "type": "logic.if@1", "config": { "left": "{{ nodes.cpu.output.max }}", "op": ">", "right": "{{ params.cpuLimit }}" } },
    { "id": "find", "type": "opsx.finding.create@1", "config": { "title": "High CPU on {{ target.name }}" } }
  ],
  "edges": [["t1", "cpu"], ["cpu", "if1"], ["if1:true", "find"]],
  "layout": { "t1": [0, 0], "cpu": [240, 0] }
}
```

- `type` names a node type **and its version** (`@1`), so old workflows keep running when a node type changes.
- Expressions are **references only** in Phase 1 (`{{ nodes.x.output.y }}`, `{{ params.p }}`, `{{ target.name }}`) plus
  comparison and transform nodes. No `eval`. Phase 2 adds a bounded expression language evaluated in a worker thread
  with a time and memory limit.

## 5. Node contract: how the library stays extensible

Every node type is a registered module with the same shape. The engine knows nothing about any specific node.

| Field | Meaning |
|---|---|
| `type`, `version`, `category` | e.g. `splunk.search@1`, category Integration |
| `configSchema`, `inputSchema`, `outputSchema` | JSON Schema: the editor builds its form from it and validates before saving |
| `requires` | Capabilities it needs from the target or connection, e.g. `aws:ec2:DescribeInstances`, `exec:linux:diag` |
| `class` | `logic` (no effect), `internal` (class 2), `diagnostic` (class 1), `change` (class 3) |
| `cost` | `light` or `heavy` (a long search, a big log read): heavy diagnostics get tighter limits and can require approval |
| `perTarget` | Runs once per resolved target, or once per run |
| `execute(ctx)` | Gets inputs, config, target, a scoped connection handle and a deadline; returns output or a typed error |
| `dryRun(ctx)` | What it would do, without running it (required for every diagnostic command, external call and change node) |

The engine enforces the class: a `change` node can't be registered while ADR-0010 isn't accepted; a node can't call
an adapter operation of a higher class than it declares.

New technology later (firewall API, EDR, internal app) = a new **integration**: a connection kind plus action nodes,
either written as a module or, for HTTP APIs, **declared** (base URL, auth type, operations with method, path,
parameters and class) without code (Phase 3). An operation declared as diagnostic must be a read (GET or a documented
read operation); anything else is `change`. The engine, editor and history don't change.

Node library by phase:
- **Phase 1:** manual trigger, select targets, OpsX read (sources, issues, findings, ingestion), Splunk read (existing
  bounded reads plus bounded free-form search), AWS read (inventory, status, CloudWatch), if / else, compare, set
  variable, filter, merge; internal: save result, create finding, notify (configured channels).
- **Phase 2:** schedule, webhook, OpsX event, switch, loop, parallel, wait, sub-workflow, retry and error branch, report.
- **Phase 3:** declared HTTP integrations, approval, **controlled remote diagnostics** (§8.1).
- **Phase 4:** templates, isolated code node, analytics. External changes only after ADR-0010.

## 6. Target & capability registry

A read model over existing tables, not a new inventory.

| Target type | Comes from | Typical capabilities |
|---|---|---|
| `customer` | customers | OpsX read |
| `splunk_environment` | Splunk connections | Splunk read (health, searches, diagnostics) |
| `source` (host, index, sourcetype) | approved expectations | OpsX read, Splunk read scoped to it |
| `aws_instance`, `aws_volume` | `aws_resources` | AWS read; remote diagnostics when an execution connection exists (Phase 3) |
| `server` (Linux / Windows) | AWS instances, recorded components, or registered by an engineer | Remote diagnostics through SSH, SSM or the agent (Phase 3) |
| `component` | recorded topology | Context only, until an integration exists |
| `endpoint` | declared HTTP integrations | That integration's operations |

Each capability records: **operation, class, cost, adapter, connection, available now or not, and why** (from the
Doctor result and the last read). The editor shows only what a target can really do. Before a run, OpsX lists every
step a selected target can't run and why; the engineer runs without those targets or stops.

**Access never widens on its own.** A Splunk read token, the AWS read role or a diagnostic SSH user can't be promoted:
diagnostic command access needs an **execution connection**, and changes would need a separate **change connection**
with its own credentials (ADR-0010).

## 7. Dynamic target selection

Stored in the workflow as a **target spec**: `one` (ID), `many` (IDs), `all` (of a type), `customer` (all of a type
for a customer), `filter` (Region, OS, environment, tags, type, state), `discovered` (output of an earlier node), or
`input` (asked at run time).

- **Run now** can override the spec for that run only. The override is stored on the run, never on the workflow, and
  never changes a schedule.
- At run start OpsX **resolves the spec to a concrete list, filtered by what the user is allowed to touch**, and stores
  that list on the run. Schedules resolve the filter at each run, so new matching servers are included automatically
  and the record shows exactly which were used.
- One run with 100 targets = 100 independent **branches**. One failing branch never discards the other 99: the run
  ends `partial` with each branch's result kept.

## 8. Execution engine

**Native graph interpreter in TypeScript, with durable state in Postgres.** (Evaluation in §12.)

- **Queue:** `workflow_runs` rows claimed with `SELECT … FOR UPDATE SKIP LOCKED`. No new service; restart-safe.
- **Checkpoint per step:** every node execution (per target) writes a `workflow_steps` row: status, input hash,
  output (size-capped), error, timings. After a restart the runner resumes from the last finished steps; a step that
  was running is retried only if its node declares itself safe to retry (logic, internal-idempotent and light
  diagnostic nodes; a heavy diagnostic is not re-run automatically).
- **Graph:** a validated directed graph. Branches follow `true` / `false` / `case` ports; parallel paths run with a
  per-run concurrency limit; loops are bounded (max iterations); merge waits for its inputs.
- **States:** queued, running, waiting for approval, completed, partial, failed, cancelled, timed out.
- **Limits:** per-node timeout, per-run deadline, max steps, max output size, max parallel targets, per-workflow and
  global concurrency, and a **per-target and per-connection rate limit**, so diagnostics can't overload a customer's
  Splunk, a server, or AWS API limits.
- **Separate process:** a `workflow-runner` container (same image, own entrypoint, own DB pool, its own database role
  without access to tables it doesn't need). If it crashes or is switched off, monitoring keeps running.

### 8.1 Flexible Splunk searches, executed safely (Phase 1)

Custom searches are a main part of the Studio. Text filtering alone is not trusted; each layer stands on its own:

1. **Splunk parses it, OpsX checks what Splunk parsed.** Every search is sent first to Splunk's own parser
   (`POST /services/search/parser`, always with `parse_only=t`: without it Splunk *runs* subsearches while parsing,
   checked on a test Splunk 2026-11-07). The parsed command list is checked against an **allow-list** of read commands
   (search, where, eval, stats, tstats, timechart, table, rex, lookup, inputlookup, append, join …). Anything not on the
   list is refused, so a new or unknown command is refused by default; `collect`, `outputlookup`, `sendemail`,
   `delete`, `map`, `script`, `rest` and the rest are simply not on it.
2. **Subsearches are parsed too.** Splunk's command list doesn't include commands inside `[ … ]` (checked: a `collect`
   inside a subsearch didn't appear). OpsX takes each bracketed subsearch from the parsed arguments and sends it to
   the parser again, recursively, to a maximum depth of 3; deeper nesting is refused.
3. **Macros are refused** in Phase 1: a backtick macro expands at run time into SPL nobody checked.
4. **The read-only role is the hard boundary.** The search runs with the connection's token, whose role has no write,
   admin, `run_*` or scheduling capabilities and only the allowed indexes. Splunk itself refuses what the role can't do,
   whatever the text says.
5. **Splunk-side limits on that role** (recommended in the setup runbook): `srchTimeWin`, `srchMaxTime`,
   `srchJobsQuota`, `srchDiskQuota`. These hold even if an inline `earliest=` widens the window.
6. **OpsX-side limits per search:** time window set by the job (`earliest_time` / `latest_time`, max 24 h by default),
   `max_count` and result rows (10,000), `max_time` (60 s, Splunk finalizes the job itself), an HTTP deadline, and at
   most 2 workflow searches at once per Splunk environment (all configurable). Monitoring searches don't share this
   budget.
7. **Audit:** the exact SPL, parsed commands, connection, duration and result count are stored on the step.

A refused search fails its step before anything runs, with the reason (which command, which layer).

### 8.2 Controlled remote diagnostics (future, Phase 3)

Running a command on a server is a class 1 operation when the command only reads. It still needs its own design
because a command channel is powerful.

- **Command catalog, not a shell.** Engineers pick from approved diagnostic commands with typed parameters
  (`service.status(name)`, `disk.usage()`, `process.top(n)`, `log.tail(unit, lines ≤ 500)`, `net.listen()`,
  `file.read(path)` limited to allowed paths). OpsX builds the exact command line; no free text reaches a shell.
  Admins can add catalog entries; each is reviewed and marked diagnostic.
- **Execution adapters** (pluggable, chosen per environment and its security requirements; one interface
  `run(target, catalogEntry, params, limits)` so the engine never knows which one is used). For the current AWS lab,
  **AWS SSM is the likely first adapter** (no inbound port, IAM-scoped); SSH and the agent use the same interface:

  | Adapter | Works where | Identity | Notes |
  |---|---|---|---|
  | **SSH** | Anywhere OpsX can reach the server | Dedicated low-privilege user, key in `secrets`, host key pinned | Server-side restriction (forced command or a wrapper that accepts only catalog IDs) so a stolen key still can't run arbitrary commands |
  | **AWS SSM Run Command** | AWS instances with the SSM agent | IAM permission limited to OpsX's own SSM document (condition on the document ARN) | No inbound port. The IAM permission to run commands is separate from the read role |
  | **OpsX agent** | On-premises, hybrid, no inbound access | Agent identity registered in OpsX; polls OpsX over HTTPS | Runs only catalog commands it knows; the most portable option, also the most to build |

- **Limits:** per-command timeout, output cap, one command per server at a time, low CPU / IO priority where the OS
  allows, and a daily budget per server.
- **Audit:** who, which command and parameters, which server, the output hash, and the result.

### 8.3 External changes (designed for, not built)

The node class, permission names, separate change connections and approval step exist in the model, so changes
don't need a redesign later. Building any class 3 node requires ADR-0010, a security review, a named approver per
action, dry run, change window support and rollback notes.

## 9. Triggers, schedules, history

- **Manual** (Phase 1): Run now, with target and parameter overrides, or **Dry run**: it validates, resolves targets,
  checks capabilities and calls `dryRun` on every diagnostic, external and change node.
- **Schedule** (Phase 2): cron with a time zone, always runs the **published** version.
- **Webhook** (Phase 2): per-workflow URL with its own secret, size limit and rate limit; the body becomes the trigger
  output. **OpsX events** (Phase 2): issue opened or recovered, source state change, through an outbox table written
  by the assurance code (one insert, no waiting).
- **Every run stores:** workflow, version, who or what started it, start and end, resolved targets, inputs, every
  step with status, output and error, overall result, and the findings or evidence it produced. Evidence records can
  be signed like delivery proofs.

## 10. Lifecycle and versions

Draft → Test (dry run) → Publish → Active (or Disabled). Each publish creates an immutable version; runs reference
the version ID. Editing creates a new draft and never touches a running run or the published version. Engineers can
compare, restore (= publish an old version again) and duplicate.

## 11. Security

| Control | Proposal |
|---|---|
| Permissions | Per class: `workflow.view`, `workflow.edit`, `workflow.publish`, `run.diagnostic`, `run.diagnostic.heavy`, `run.internal`, `run.exec` (remote diagnostics), `run.change` (reserved), `workflow.approve`, `integration.manage` |
| Default role mapping | engineer: view, edit, run diagnostic and internal. soc_lead: + publish, heavy diagnostics, remote diagnostics, approve. admin: + integrations and execution connections. Nobody gets `run.change` until ADR-0010 |
| Scope | A user runs only against customers and targets they may see; target resolution filters by it |
| Credentials | By reference only. Outputs and logs are scrubbed of anything matching a stored secret or token pattern |
| Outbound HTTP | Only to hosts declared in an integration (allow-list); private, loopback and link-local addresses (including the cloud metadata address 169.254.169.254) blocked unless explicitly allowed; no redirects to other hosts; size and time limits |
| Free-form Splunk searches | Diagnostic, under the read-only role: time window, result count and runtime capped; commands that write or send (`delete`, `collect`, `outputlookup`, `sendemail`, `script` and similar) refused; heavy searches need `run.diagnostic.heavy` |
| Remote diagnostics | Catalog commands only, per-server limits and budget, separate execution connections (§8.1) |
| Code nodes | Phase 4 only, in an isolated sandbox (separate process or container: no network unless allowed; CPU, memory and time limits) |
| Audit | Create, edit, publish, run, approve, cancel, disable, every remote command: all in the audit log |
| Kill switch | An admin can disable all custom workflows, one workflow, one integration or one execution connection instantly; running runs stop at their next step |

## 12. Build or adopt?

| Option | Fit | Verdict |
|---|---|---|
| **n8n** | Very capable, but the Sustainable Use License allows internal use; offering it inside a product needs a separate "n8n Embed" agreement. Its own UI, users and credentials would duplicate OpsX's | Not used |
| **Temporal** (server MIT) | Excellent durability, but adds a cluster (server, UI, admin and a database) to every OpsX install, and user-drawn graphs still need our own interpreter running as a Temporal workflow | Not now. Revisit if run volume grows a lot |
| **Node-RED** (Apache 2.0) | Flow editor plus runtime, but its own UI, auth and runtime model; hard to tie into OpsX targets, evidence and permissions | Not used |
| **pg-boss** (MIT, Postgres) | Durable jobs and cron in Postgres | Not needed: a small `SKIP LOCKED` queue does the same without a dependency |
| **Native interpreter + Postgres** | Small, fits ADR-0002, works on AWS, on-premises or hybrid, uses OpsX auth, targets and evidence directly | **Chosen** |
| **Editor: React Flow** (`@xyflow/react`, MIT) | Nodes, ports, edges, pan, zoom, minimap, selection | **Chosen** for the canvas only; it is not an engine |

New dependency to review before adding: `@xyflow/react` (web).

## 13. Screens

`/workflows`: **left** library (search, filters, folders, status, last run, run count, Create Workflow); **centre**
React Flow canvas (palette by class, drag, connect, pan, zoom, fit, minimap, search, group, per-node run result
overlay); **right** inspector that changes with the selection (node config from its schema, targets, connection,
class and cost, timeouts and retries, workflow schedule and permissions, run controls). Bottom drawer: runs and step
results. Each node shows its class by colour and label. No sample results: an integration that isn't connected shows
as unavailable, with its reason.

## 14. Phase 1 deliverable (first build after approval)

Tables `workflows`, `workflow_versions`, `workflow_runs`, `workflow_steps`; the runner container; node registry with
the Phase 1 nodes (§5); target registry over existing tables; Run now with overrides; Dry run; run history with
per-step results; the Studio screens; permissions mapped to today's roles. **Externally read-only** (class 1 reads
through existing connectors), internal operations allowed (class 2). Validation on the lab: a "Server health"
workflow (AWS CPU + Splunk health + OpsX sources) for one, five and all targets; a restart test (stop the runner mid-run
and check that it resumes); a monitoring isolation test (a heavy workflow running while the assurance checks keep their
timing).

## 15. Decisions (approved 2026-11-07; limits configurable)

| # | Decision | Recommendation | Why |
|---|---|---|---|
| 1 | ADR-0009 (three classes; monitoring core read-only for good) | **Accept now**; ADR-0010 only when the first external change is wanted | Sets the boundary before code exists |
| 2 | Engine | **Native interpreter + Postgres, React Flow editor** (already agreed) | No extra infrastructure, hosting-independent |
| 3 | Roles | **Map onto today's three roles** with the class permissions above; add custom roles when a customer needs them | Least new surface now; the permission names don't change later |
| 4 | Free-form Splunk searches in Phase 1 | **Decided 2026-11-07:** yes, flexible, with the layered safe execution in §8.1 (Splunk parser + allow-list, subsearches, no macros, read-only role, role quotas, OpsX limits) | Text filtering alone isn't enough |
| 5 | First remote-diagnostics adapter (Phase 3) | **Decided 2026-11-07:** one adapter interface for SSM, SSH and agent; choose per environment. AWS SSM is the likely first for the AWS lab | No inbound port and IAM scoping on AWS; SSH and the agent cover other environments |
| 6 | Run history retention | **90 days for runs and steps; evidence attached to a finding kept with the finding; outputs capped at 256 KB per step** | Enough for investigation and reports, bounded storage |
| 7 | Who may publish | **soc_lead and admin**; engineers save drafts and run published workflows | A second pair of eyes before a workflow runs on a schedule |
| 8 | Concurrency defaults | **4 runs at once, 10 targets in parallel per run, 1 remote command per server** | Safe start; raise per installation |

## Sources (checked 2026-11-07)

- n8n Sustainable Use License and Embed: https://docs.n8n.io/n8n-community-license/sustainable-use-license and https://docs.n8n.io/faircode-license
- Temporal server licence (MIT): https://docs.temporal.io/dev-guide/typescript/project-setup
- pg-boss (MIT, cron): https://github.com/timgit/pg-boss
- React Flow / xyflow (MIT): https://github.com/xyflow/xyflow
