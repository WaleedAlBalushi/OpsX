# Workflow Studio: universal actions (proposal, 2026-11-07)

Status: **in progress.** Extends `docs/WORKFLOW_STUDIO_DESIGN.md` and ADR-0009. The owner asked to start on 2026-11-08;
**U1–U4, U6, U7 and the Code node are built** (see §6–§12): the plan is complete. The decisions in §5 were taken on 2026-11-08.

Goal (owner, 2026-11-07): an engineer creates a workflow, defines what it does, chooses where it runs and runs it
with authorized capabilities, **without a developer hard-coding each operation**. Example: run `uptime` on 15
servers, see the output, status and evidence per server, and reuse the workflow tomorrow with another permitted
command or another set of servers.

---

## 1. Review of Phase 1 against the goal

| Area | Phase 1 today | Gap |
|---|---|---|
| Node library | Every node is a TypeScript module (`server/src/workflows/nodes/*`) | A new operation = new code + release |
| Connections | `splunk` and `aws` kinds only; capability computed ad hoc in `targets.ts` | No execution, HTTP or generic connections; no "what can this resource do, through what" |
| Resources | customers, Splunk environments, Splunk hosts/indexes (from baselines), AWS instances | No `server` resource; a Splunk host is not a reachable machine |
| Multi-target | The **whole graph** runs once per target (`engine.ts` `runBranch`) | Can't combine results across targets ("3 of 15 servers have load > 5"), can't loop over a list produced by a node, can't fan out one node only |
| Data | Reference-only `{{ path }}` expressions; Set values, Filter, Merge | No transformation, mapping, parsing or computed conditions |
| Integrations | ADR-0005 universal layer exists for monitoring reads | No way to **declare** a new system's operations as data |

What stays: workflow library, canvas, drafts/versions, runs and steps history, run modes, kill switch, runner
process, safe SPL, all 14 existing nodes. Schema-1 definitions keep running unchanged.

## 2. The change in one sentence

Move from **"nodes are operations"** to **"nodes are generic executors; operations are data"**: a small, fixed set of
universal node types runs **actions** that admins and engineers define as versioned records, through **connections**
bound to **resources**, under a **policy** that decides who may run what, where.

```
 Workflow node (generic)  ──uses──▶  Action (data: typed params, template, class, parser)
        │                                   │
        └──runs on──▶ Resource ──bound to──▶ Connection (purpose: monitor | diagnostic-exec | http | change✗)
                                   ▲
                    Policy: role × action/class × connection × resource scope → allowed / approval / denied
```

Adding a new firewall, API or command means adding **records** (a connection, an integration package, an action),
not engine code. Code is only needed for a new **adapter type** (a new transport such as WinRM), which is rare.

## 3. Building blocks

### 3.1 Connections with a purpose
A connection = endpoint + sealed credentials + **purpose**. Purposes are separate grants, never inherited:

| Purpose | Examples | Class it can serve |
|---|---|---|
| `monitor` | Splunk read token, AWS read role (existing) | 1 (reads) |
| `exec_diagnostic` | SSH user `opsx-diag`, AWS SSM via a **separate** role limited to OpsX's SSM document | 1 |
| `http` | API base URL + auth (bearer, basic, API-key header, OAuth client credentials), TLS pinning | 1, per declared operation |
| `change` | — | 3, **disabled** until ADR-0010 |

Monitoring access is never execution access: a `monitor` connection can't be selected by an execution node, and an
exec connection needs its own credentials and Doctor check.

### 3.2 Resources and bindings
New resource type `server` (OS, address, tags, customer, environment), filled from AWS inventory, Splunk hosts
(engineer confirms the match) or manual / CSV registration. A **binding** links resources to a connection, either
explicitly or by rule ("every `aws_instance` in account X with the SSM agent online → SSM connection `lab-ssm`";
"tag `env=lab` → SSH `lab-ssh`"). The capability resolver (replaces the ad-hoc code in `targets.ts`) answers per
resource: which actions are available, through which connection, and why not. The editor shows this when a resource
is selected; credentials are never entered in a workflow.

### 3.3 Actions (operations as data)
`action_definitions`, versioned like workflows:

- `kind`: `command` | `http` | `splunk_search` | …; adapter-specific **template** with typed placeholders
  (`journalctl -u {{unit}} -n {{lines}}`, `GET /api/v2/policies?name={{name}}`)
- `params`: JSON Schema (type, enum, pattern, min / max); values are validated before rendering
- `class` (diagnostic / internal / change), `cost`, timeout, output cap, `requiresApproval`
- `parser`: raw text, lines, JSON, key=value, table columns, or regex with named groups → structured output
- lifecycle: draft → reviewed → **approved** (SOC lead / admin); only approved versions run outside Test run

### 3.4 Command policy (flexible, not a shell)
Three tiers, so `uptime` needs no new node and no developer:

1. **Catalog actions**: approved actions; any engineer with access to the resource.
2. **Ad-hoc diagnostic commands**: an engineer types a command; OpsX parses it to argv and accepts it only if it
   matches an admin-defined **allow-list rule** (binary + argument rules, e.g. `uptime`, `df -h`,
   `systemctl status <unit>`, `journalctl -u <unit> -n ≤500`). Executed **without a shell**: no pipes, redirects,
   `;`, `&&`, `$()`, globbing or env expansion. Unknown = refused. "Save as action" turns it into a catalog draft.
3. **Arbitrary commands / shell**: not available. Would be class 3 work under ADR-0010 with per-run approval.

The remote side is the hard boundary, like the Splunk read-only role: a dedicated low-privilege user, an SSH
forced-command wrapper (or OpsX's own SSM document) that re-checks the allow-list, so a stolen key or a bug in OpsX
still can't run arbitrary commands.

### 3.5 Integration packages (new systems without engine changes)
A declarative manifest (JSON/YAML), imported, reviewed and enabled by an admin:
connection kind (fields, auth type, Doctor operation), operations (method, path, params schema, class, response
mapping, pagination). Each enabled operation appears in the palette under the integration's name and runs through
the generic HTTP adapter. Rules: a diagnostic operation must be a read (GET/HEAD, or a POST the admin explicitly
declares read-only, e.g. a search API); anything else is `change` and refused today. Complex systems (Splunk, AWS)
stay code connectors.

### 3.6 Universal node types (all executable)

| Node | Does |
|---|---|
| **Select targets** | Static list, filter (customer, type, tags, OS, Region, state, capability available), or a list from an expression; output = resource list |
| **For each** | Runs its body per item with concurrency N, batch size, error policy (continue / stop / stop after K failures); then **collects** all results into one list |
| **Remote command** | Catalog action or ad-hoc allowed command, on one resource or a list; per-target stdout, stderr, exit code, duration, connection, host identity |
| **HTTP request** | Through an `http` connection only; host allow-list, SSRF guard (private / link-local / metadata blocked unless the connection allows that range), no redirect off-host |
| **Integration action** | Any operation from an enabled integration package |
| **Transform** | Map / filter / group / aggregate / reshape with a pure expression language |
| **Code** (later step) | Small JavaScript in a sandbox (no network, no files, memory and time limits); class logic |
| Existing 14 nodes | Unchanged; Splunk / AWS / OpsX nodes also accept a list of targets |

### 3.7 Data model inside a run
- Every output is JSON; lists are first-class. Action nodes given a list fan out **inside the node** and return
  `[{ target, status, output, error }]`, so "run on 15 servers" is one node, and a following If / Transform sees all
  15 results.
- Expressions: keep `{{ path }}` references; add `{{= expression }}` evaluated by a pure, side-effect-free language
  (candidate: JSONata; to verify before adopting). Used in any field, conditions and Transform.
- The workflow-level target spec stays and becomes an implicit outer **For each**, so existing workflows behave as
  today. Loops are ordinary nodes (For each … Collect), so the definition format did not change (still `schema: 1`).

### 3.8 Execution, limits, evidence
- Checkpoint **per node per item** (`workflow_steps` gets an item key): a restarted runner skips finished servers;
  a command that was running when the runner died is **not** re-run automatically (marked "outcome unknown").
- Limits (admin-configurable): max targets per run, per-node concurrency, **per-connection** and **per-resource**
  concurrency (one command per server at a time), per-action timeout and output cap, daily budget per server, and a
  separate **execution kill switch** next to the workflow one.
- Policy is checked at save (warning), at run start (the resolved list shows each target's allowed / denied / needs
  approval and why) and at every step (hard). Approval reuses change approvals; the run waits in `waiting_for_approval`.
- Audit per execution: user, workflow version, action version, exact argv or request, connection, resource identity
  (host key fingerprint / instance ID), exit code, output hash, duration.

## 4. Implementation order (each step shippable and verified on a throwaway stack)

| Step | Delivers | Why this order |
|---|---|---|
| **U1 Engine: lists and loops** | Schema 2, item checkpoints, Select targets, For each + collect, list-targets on existing nodes, error policies, concurrency limits | Everything else depends on it; provable with existing Splunk / AWS nodes |
| **U2 Data** | `{{= }}` expressions, Transform node, output parsers | Needed to use results across targets |
| **U3 Connections & resources** | Connection purposes, `server` resources, bindings, capability resolver, editor shows capabilities | Execution needs a place to come from |
| **U4 Remote command** | Adapter interface, **SSH adapter** (pinned host key, argv, dedicated user, wrapper), command policy (allow-list + catalog), actions table, Save as action | The `uptime` × 15 case works end to end |
| **U5 SSM adapter** | Same node through AWS SSM with a separate role and OpsX's SSM document | Lab-native; needs an IAM change on your side |
| **U6 HTTP + integration packages** | HTTP connection, HTTP request node, SSRF guard, manifest import / review / enable, operation nodes | New systems without engine changes |
| **U7 Governance** | Approval step, policy editor, action review screen, execution audit page | Hardens what U4–U6 opened |
| then | Code node (sandbox), Phase 2 triggers (schedules, webhooks, events) | |

Docs per step: this file, `WORKFLOW_STUDIO_DESIGN.md`, a new ADR (next free number; ADR-0010 stays reserved for
external changes), `docs/ROADMAP.md`, a progress note, and the Splunk / SSH / SSM setup runbooks.

## 5. Decisions (owner, 2026-11-08)

1. **Commands**: typed commands that pass the admin allow-list (tier 2) **and** catalog actions. No shell.
2. **Adapters**: **SSH and AWS SSM both**, behind the one adapter interface, in U4 (U5 merges into U4).
3. **Approvers**: a **SOC lead or an admin** approves actions, allow-list rules and integration packages (never
   the author of the change).
4. **Code node**: **yes, after U4** (sandboxed JavaScript, no network or files, memory and time limits).

## 6. U1 as built (2026-11-08)

- **Nodes** (`server/src/workflows/nodes/loops.ts`, category "Targets & loops"):
  - *Select targets* (internal): target type, customer (name or ID), name contains, Region, state, tag, "only
    targets that can" (search Splunk, be read from AWS, be read from OpsX), at most N. Output `targets`, `count`,
    `matched`, `leftOut` (name + why), `limited`. Reads OpsX's own inventory only, so a dry run shows the real list.
  - *For each* (logic, port `each`): list expression, at the same time (1–50, capped by the admin's parallel-targets
    limit), when an item fails: continue with the others / start no new items. Max list size = the max-targets limit.
  - *Collect*: ends the loop; output `items` (`index`, `key`, `name`, `status` ok / warn / failed / not_run,
    `output`, `message`, `error`), `count`, `ok`, `warn`, `failed`, `notRun`.
- **Body** = every node reachable from For each until its Collect (`graph.ts` `loopBody`/`loops`). Validation: exactly
  one Collect, at least one step, nothing enters the body from outside, only body steps lead into Collect, no For
  each inside a For each yet, `{{ item }}` / `{{ loop }}` only inside a body, no Collect without a For each.
- **Engine** (`engine.ts`): each item runs the body with its own state; an item that is a target (key, type, name)
  becomes the steps' `target`. Scope adds `item` and `loop.index` (0-based) / `loop.count`. Item result: failed if a
  step failed, else its Set result, else OK. Steps are keyed by run, node, target and item
  (`item_key = "<for each id>:<index>"`, migration `202611141000_workflow_loops.sql`), so a restarted runner skips
  finished items and never repeats a non-retry-safe step. Run status: some items failed → Partly failed, all → Failed.
- **UI**: run history lists the items under their For each (status, item name, the failing step's error, each item's
  steps); the canvas shows how many items a body step ran for and how many failed; the run list says
  "N of M items without a failure".
- Not built in U1: a For each inside a For each, node-level "run on a list" without a loop, resume after a runner
  restart in the middle of a loop is designed but was not tested.

## 7. U2 as built (2026-11-08)

- **Computed expressions** in every field: `{{= expression }}`, evaluated with **JSONata 2.2.2** (MIT, no
  dependencies, pinned). A whole-field expression keeps its type; inside text it is interpolated (there it can't
  contain `}}`). References and expressions are filled in **one pass over the original text**, so a value that comes
  out of one is never read again as a reference or expression. Reads the same scope as references (params, target,
  input, item, loop, run, `nodes.<id>.output`); inside `[ ]` paths start at each item, `$$` is the top.
- **Limits**: each evaluation stops after 1,000 ms or nesting deeper than 500 (JSONata's evaluate entry / exit
  hooks); JSONata has no access to files, network, process or JavaScript objects (`constructor`, `__proto__` read
  nothing). Syntax errors are shown on the node when saving; a failing expression fails its step (a dry run shows it
  as written).
- **Transform** (`data.transform`): one JSONata expression, written as is (`raw` field); its result is the output.
  A dry run evaluates it too (pure).
- **Parse text** (`data.parse`): JSON, lines, key = value, table (first line = columns), pattern first match,
  pattern every line; named groups become fields; numbers become numbers (optional). Runs in a **worker thread**
  with 64 MB memory, stopped after 2 s, text capped at 512 KB, pattern at 500 characters, so a pattern that
  backtracks without end (`^(a+)+$`) can't block the runner. Keys `__proto__` / `constructor` / `prototype` are
  dropped.
- Editor: ƒ marks fields that accept references and expressions, one line explains both, multi-line help, JSONata
  fields as code boxes, canvas summaries for both nodes.
- Not built: a live "try it" preview of an expression against the last run (later).

## 8. U3 as built (2026-11-08)

- **Execution connection kinds** `ssh` and `aws_ssm` (migration `202611151000_execution_kinds.sql`), created by an
  admin in Setup › Connections. They have no host (one credential, many servers; `connections.host` may be empty only
  for these kinds). SSH: dedicated low-privilege user + private key (sealed). SSM: Region, account ID, optional role to
  assume and external ID, optional OpsX SSM document; no secret (`connections.settings`).
- **Their check** says "comes with the adapters in U4" (status partial). **Execution needs status `ok`** (every step
  passed), stricter than reads (which accept partial). So no server is reachable until U4's check passes.
- **Servers** (`servers` table): name, address (SSH), EC2 instance ID (SSM), OS, customer, environment, tags, Splunk
  host name, where it came from. Added by a SOC lead or admin by hand or from what OpsX knows (AWS instances, Splunk
  hosts not yet added). Removing a server removes its own bindings.
- **Bindings** (`execution_bindings`): an execution connection reaches one server or a rule (customer, environment,
  OS, name contains, tag; at least one condition, never "every server"). Admin only, audited. Only SSH / SSM
  connections can be bound: a Splunk token or the AWS read role is refused.
- **Access rules** (`server/src/execution/access.ts`, pure): explicit binding first, then rules by priority; a route
  can't be used when the binding is off, the connection belongs to another customer, its check hasn't fully passed,
  SSH has no address, or SSM has no EC2 link; each says why.
- **Workflows**: new target type `server`; Select targets has "Run commands" and Environment; a server target carries
  its routes. Reaching a server is not permission to run anything (U4: allow-list, actions).
- **Page**: Workflow Studio › **Servers & access** (`/workflows/servers`): servers with "Can run commands" and why,
  a drawer per server with every way to reach it, the bindings table (admins switch off / remove), add servers and
  add binding drawers.

## 9. U4 as built (2026-11-08)

- **Allowed commands** (`command_rules`, `server/src/execution/commands.ts`): patterns with literal words and
  placeholders `<name>` (one safe word, never starting with "-"), `<name:a-b>` (whole number range),
  `<name:/folder/>` (path under a folder, no ".."). The first word is a literal program. A typed command is split by
  OpsX; any shell character (`; & | $ \` < > ( ) { } [ ] * ? ~ ! # \ " ' ^ %`, new lines) is refused, not escaped.
  Engineers propose, a SOC lead or admin who isn't the author approves (database check too); approved rules are
  disabled, never deleted. "Would this command be allowed?" shows the matching rule or why none matches.
- **Adapters** (`server/src/execution/adapters.ts`, one interface): **SSH** (`ssh2` 1.17.0, pinned): pinned host keys
  only (OpenSSH `SHA256:` fingerprint), no input, output capped, timeout; **AWS SSM** (`@aws-sdk/client-ssm`
  3.1156.0): `SendCommand` with OpsX's own document `OpsX-Diagnostic` (runs as `opsx-diag`, SSM refuses parameters
  with shell characters), polled with `GetCommandInvocation`; own role, separate from the read role. Arguments are
  single-quoted for the remote side (they can't contain quotes).
- **Checks**: SSH connection = user + readable private key; SSM connection = identity, the document is OpsX's,
  managed instances listable. **Each server is checked on its own** (`server_access_checks`): SSH shows the host key
  and waits for an admin to trust it, then signs in and runs `uname -s`; SSM: agent online, Linux, `uname -s` through
  the document. A route works only with a passed check for that server and connection. A changed host key (at a check
  or in a run) closes that way in until an admin trusts the new key.
- **Remote command node** (`exec.command`, category Servers, class diagnostic, never retried after a restart):
  command (references and `{{= }}` allowed; the result must still match a rule), through (auto or one connection),
  timeout, fail on non-zero exit. Output: stdout, stderr, exit code, rule, way in, duration, output hash. Dry run:
  allowed and reachable, nothing sent. One command per server at a time.
- **Switches and limits**: `remote_commands` (admin) stops every remote command; `execTimeoutSec` (≤ 120),
  `execMaxOutputBytes`, `execConcurrency`. **Audit**: every command (`exec.command`: server, command, rule,
  connection, exit code, output hash, run), every check, trust and rule change.
- Setup: `docs/runbooks/remote-commands.md` (opsx-diag user, SSH key options, SSM document, IAM policy limited to the
  document and to instances tagged `opsx-diagnostics = enabled`).
- Not built: Windows commands; an SSH forced-command wrapper on the server; SSM validated only by code review and unit
  shape (no AWS here): the lab check is the owner's step.

## 10. U6 as built (2026-11-08)

- **HTTP API connections** (kind `http`, Setup › Connections): host, port, TLS (pin like Splunk), sign-in (bearer,
  API key header, user + password, none; secret sealed), base path, health path, **allow a private address** (admin;
  for internal APIs), and optionally the **integration package** whose operations alone may use its credentials.
  Doctor: address allowed, certificate, one GET of the health path (401 / 403 = wrong or weak credentials).
- **Guards** (`server/src/execution/http-api.ts`): a workflow gives a path, never a URL (`//`, `scheme://` and `..`
  before `?` refused; a URL inside a query value is just a value); the address is resolved once, checked and used
  for the connection (no DNS rebinding); loopback, link-local / cloud metadata (169.254.169.254, fd00:ec2::254),
  unspecified and multicast are always refused, private ranges only when allowed; certificate checked before any
  credential is sent; redirects never followed; `Authorization`, `Cookie`, `Host` can't be set by a workflow;
  timeout, response size (`maxOutputBytes`) and request body (64 KB) limited. Every call audited (`http.request`:
  connection, method, path, status, body hash, run).
- **HTTP request node** (`http.request`): GET or HEAD, path / query / headers with references and `{{= }}`; output
  status, ok, JSON or text body, a few headers. A connection reserved for a package can't be used here.
- **Integration packages** (`integration_packages`, `server/src/execution/integrations.ts`): a JSON manifest (key,
  name, version, sign-in, base / health path, operations with method, path with `{param}`, typed parameters in path /
  query / body with pattern, enum, min / max, a body template, a JSONata `output`). Validated on check, import and
  again at approval; every problem named. GET / HEAD are reads; **only a POST may be declared read-only**
  (search APIs); PUT, PATCH, DELETE are refused (ADR-0009). Path values must be one plain segment. An admin imports;
  a SOC lead or admin who didn't import it approves (database check too); approving a version replaces the previous
  one. Page: Workflow Studio › **API integrations**.
- **Each approved operation is its own palette entry** (category = package name) that runs as
  `integration.action@1` with a preset (package, operation) and its parameters as fields; adding a new system needs
  no code, no restart.

## 11. U7 as built (2026-11-08)

- **Policies** on every allowed command and every integration package: who may use it (the role of the person who
  started the run: engineers and up, SOC leads and admins, admins only) and **each use approved**. Set by a SOC lead or
  admin on the Allowed commands and API integrations pages; audited.
- **Approvals** (`workflow_approvals`, `server/src/workflows/approvals.ts`): a step that needs a person records a
  request (exactly what will happen: command and server, or method, path and body) and waits; other paths and other
  items of a For each keep running; then the run is **waiting**. A SOC lead or admin **who didn't start the run**
  (database check too) approves or rejects (a note is required to reject), one request or all of a run at once. When
  nothing of the run is pending, it goes back to the queue and resumes from its checkpoints, so finished steps never
  run twice. Rejected: the step fails with who and why. Requests expire after `approvalHours` (24 h, admin limit) and
  the step fails as expired. Cancelling a waiting run closes its requests.
- **Wait for approval** node (`logic.approval`, internal): pauses the run with a message (references and `{{= }}`
  allowed); output: who approved, the note, when.
- **Approvals & activity** page (`/workflows/activity`): what waits (grouped per run, Approve / Reject, all at once),
  recently decided, and every remote command and API call of the last 7 days from the audit log with its workflow,
  run and who started it.

## 12. Code node as built (2026-11-08)

- **Code** (`data.code`, logic): a JavaScript function body that reads `input` (default: the previous step's output)
  and returns the step's output; `log(...)` adds up to 50 lines to the step's evidence.
- **Sandbox** (`server/src/workflows/code.ts`): a fresh **QuickJS** engine (WebAssembly,
  `quickjs-emscripten-core` 0.32.0 + `@jitl/quickjs-wasmfile-release-sync` 0.32.0, pinned, MIT) inside a fresh
  **worker thread** per run. No Node inside QuickJS: no `require`, `process`, files, network or timers. Limits: time
  (default 1 s, at most 5 s; QuickJS interrupts at the deadline, the worker is terminated 1.5 s later as a backstop),
  32 MB QuickJS memory plus the worker's own heap limit, 256 KB stack, code 20,000 characters, input and result 1 MB
  each (JSON). An engine crash (checked: very deep recursion aborts QuickJS) ends only that worker.
- Admin switch `code_nodes` (`PUT /api/workflows/settings` `codeNodes: false`); a dry run doesn't execute code.
- Cost: about 0.3 s per Code step (worker start + engine load), measured on the throwaway stack.
