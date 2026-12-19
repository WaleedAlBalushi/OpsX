# OpsX V3: developer handover

Written 30 Nov 2026 by the outgoing developer (Developer 2), from the repository at `7400400` on `rebuild/opsx-v3`, its
commits and docs, and the owner's own statements about what was tested on the lab. **Read this first**, then the
documents named in §12.

Status words used throughout (be strict with them):

| Word | Meaning |
|---|---|
| **Accepted** | The owner used it on the real lab and said it works |
| **Lab-verified** | Seen working on the real lab (owner or developer), but the owner hasn't signed off the whole feature |
| **Implemented** | Code and automated tests exist and pass; not seen working on the real lab |
| **Partial** | Some of it exists or was checked; the gap is named |
| **Deferred** | Built or designed, switched off by the owner's decision |
| **Not started** | Nothing built |

Passing unit tests never makes something Accepted.

---

## 1. Project overview

**What OpsX is.** A self-hosted SOC engineering operational-assurance platform for managed security services. It
answers one question per customer and per managed service: *are we delivering what we promised, and what evidence
proves it?* It is not a SIEM, EDR, ITSM or general automation engine (`AGENTS.md`, `docs/rebuild/PRODUCT_CHARTER.md`).

It should answer:
- What services do we provide to each customer?
- What was promised (approved baseline), what is configured, and what is actually observed?
- What is healthy, failing, missing, or unverifiable?
- Why did a problem occur, and what evidence supports the explanation (a hypothesis until a person confirms it)?
- What changed, who changed it, and what was verified afterwards?

**Rules that never bend** (`CLAUDE.md`, `AGENTS.md`):
- No data ≠ Healthy: missing evidence is Unknown, never green.
- Integration down ≠ customer down.
- Condition and evidence quality are separate answers.
- Acknowledged ≠ recovered: recovery needs fresh evidence.
- No AI decides health.
- **No fake or seeded data in the product.** Fixtures live only in tests.

**Users.** Viewer (read-only), Engineer (requests operations, investigates), SOC Lead (approves others' requests), Admin
(set-up; may approve others; may use a recorded Admin Override on their own requests in permitted non-production
environments, ADR-0013).

**Technology.**

| Layer | What |
|---|---|
| Web | React 19, TypeScript, Vite 8, Tailwind 4 with shadcn/radix, lucide icons, `@xyflow/react` + `elkjs` (owner-approved) for diagrams; served by nginx 1.27 |
| API and background services | NestJS on Node 22 (`node:22-alpine` images), TypeScript |
| Database | PostgreSQL 17, plain SQL migrations (`server/migrations/*.sql`, 57 files, additive) |
| Integrations | Splunk REST (read-only token, pinned certificate); AWS SDK v3 (EC2, IAM, SSM, CloudTrail, Cost Explorer, Budgets, Config, Security Hub, …); SSH (`ssh2`) |
| Deployment | Docker Compose, one image per service, `cli/opsxctl` |
| Tests | vitest (server, and web pure-logic tests run through the server's vitest), bash test scripts for the server-side agents |

**Services** (`deploy/docker-compose.yml`): `db`, `migrate` (runs migrations, exits), `api`, `worker` (assurance
checks, discovery), `workflow-runner` (Workflow Studio), `aws-collector` (AWS reads), `operator` (**the only process
that changes infrastructure**: it claims approved operations, prechecks, executes, verifies), `web` (nginx with the
built app). Volume `db_data` holds all state.

**How the pieces talk.** The browser and `opsxctl` call the same API (`/api/*`). Every route is denied unless marked
`@Public()`, writes need the header `X-OpsX-Request: 1`, and roles come from `@Roles()`. The API never touches
infrastructure for writes: it records an **operation**, and the operator process executes it after approval. Reads to
servers go through **execution adapters** (`server/src/execution/adapters.ts`: SSH and AWS SSM), always to a fixed
program, never a shell. Secrets are sealed with the master key from `deploy/.env` (`server/src/security/secretbox.ts`)
and never returned by the API.

**Codebase history in one paragraph.** `main` (`0d33fee`) is the original OpsX ("v1"), live on the lab until the
rebuild. `opsx-next` (Developer 1, checkout `~/OpsX-Next`) was a separate new foundation that never ran against a real
environment. The owner chose a V3 path on branch **`rebuild/opsx-v3`**, branched from `main` at `0d33fee`: `main`'s
proven server and integrations, with a rebuilt web app and the new phases on top. The 101 commits on this branch are by
one account. The old prototype is kept only in tags `v1-prototype` and `v1-botsv3-historical`. `opsx-next` is **not**
merged; the Gate 0 documents in `docs/rebuild/` still describe that plan and are partly historical.

---

## 2. Completed work by phase

### 2.1 Before the phases: V3 rebuild of the web app (24–26 Nov)

Milestones 1–10 and the UX plan items P0, P1a, P2a/P2b, I1, Q1, T1 (`docs/rebuild/V3_PROGRESS.md`):
- the design system and app shell (icon rail, flyouts, scope switch, freshness pills);
- every workspace rebuilt on it: Command Center, Customers and Customer 360, Telemetry, Ingestion, Investigations,
  Splunk, Topology, AWS (Command Center, Explore, Resource 360, Security, Cost, Accounts, Recovery, Operations),
  Changes, Automation Studio, Reports, Settings, Connections, Lab, sign-in;
- one definition of "open problem" (R15);
- customer and time window kept in the address;
- shared sort and paging;
- side panels;
- an honest AWS count (R16);
- AWS alarms worded as AWS (R17);
- tag, stop and reboot always need an approver (Q7, Q8).

**Status:** Implemented. Many rows say "Locally verified" (checked by the developer through a read-only proxy against
the lab), not Accepted.

### 2.2 Phase 1: navigation architecture (28 Nov)

**What was built:**
- one navigation registry, `web/src/app/nav.ts`, driving the sidebar, tab rows, breadcrumbs and redirects;
- one home per capability, with contextual links elsewhere;
- old addresses redirect with their query kept;
- the authoritative map in `docs/rebuild/NAVIGATION_MAP.md`.

**Status: Partial, not accepted.**
- A server pass was done on 28 Nov against `1273a2a`, covering 55 pages.
- Four later fixes (N15–N18) still need one recheck (R19).
- **The owner said they don't like the Phase 1 result.** They will give examples at the end. Don't treat the redesign
  as accepted.

### 2.3 Phase 2: Splunk Control Center (28–29 Nov)

**What was built** (ADR-0011, runbook `docs/runbooks/splunk-control.md`):
- status, start, stop and restart, version, and recent `splunkd.log` lines for a self-hosted Splunk, on the Splunk
  environment page (`/infrastructure/:id?tab=control`);
- actions are operations: preview, policy, approval, operator, verification, audit;
- the operator runs one fixed root-owned wrapper, `/usr/local/bin/opsx-splunkctl`, through SSM document
  `OpsX-SplunkControl` (or SSH user `opsx-splunkctl`);
- verification needs the service state *and* Splunk REST health;
- production stop or restart needs two approvers and an approved change request;
- the wrapper refuses to act on OpsX's own host;
- a one-paste installer (`deploy/splunk-control/install.sh`), shown in the UI;
- operation policies accept Splunk actions.

**Admin Override** (ADR-0013):
- an admin may authorize their own waiting operation in permitted environments (`lab` by default; `test` and
  `staging` can be added; never production; never critical risk), with a reason and a confirmation;
- recorded as `decision = 'override'`, never counted as an approval;
- enforced by the API, a database trigger, and the operator again just before it acts.

**Status: Accepted for the lab (core operations).** The owner ran start, stop, restart, status and logs, the SSM path,
operation policies and Admin Override on the lab. Open UX feedback is in §7.

### 2.4 Phase 3: Splunk Search Studio (28 Nov)

**What was built** (ADR-0012, runbook `docs/runbooks/search-studio.md`):
- Platforms › Search studio, with the views Search, Library, Macros, Runs and Access;
- ad-hoc and saved SPL with `{{parameters}}` substituted safely;
- SPL safety: heavy commands blocked, time window limited per role, at most 2 concurrent searches per Splunk, 120 s
  and 5,000 rows;
- a library with versions and approval (an admin may approve their own with an override; that version then runs on
  several Splunks only in permitted environments);
- a multi-Splunk run where results stay apart per Splunk;
- history, cancellation, and 7-day result retention;
- native macros: read, and changes as operations through a **separate** macro token that needs `admin_all_objects`.
  That token isn't stored on the lab (Q10), so macros are read-only there.

**Status: Implemented and partly lab-verified.** The owner configured access on the lab. Not every acceptance test has
been confirmed.

### 2.5 Phase 4: Configuration Explorer and Server File Explorer (29 Nov)

**Splunk Configuration Explorer** (ADR-0014, runbook `docs/runbooks/splunk-config.md`), at Platforms › Configuration
(Explorer, Effective, Changes, Access):
- a separate read-only reader on the Splunk server, `opsx-splunkconf` + `splunkconf.py`, through SSM document
  `OpsX-SplunkConfig`;
- it runs with Splunk's own Python **as the Splunk user**;
- allow-listed `SPLUNK_HOME` locations only, plus `etc/system/README` for `.spec` files;
- realpath and symlink checks, protected names (`splunk.secret`, `passwords.conf`, keys, `auth` folders);
- secrets hidden on the server; output bounded to SSM's 24,000-character limit (compressed, read in windows).

The UI:
- **Explorer:** a VS Code-like tree with resizable, collapsible panes, tabs, Find, and paste-a-path.
  - The viewer has syntax colours, line numbers, find in file, wrap, copy and full screen.
  - The details panel shows metadata, stanzas, related files and compare.
  - For the stanza under the cursor it shows the effective settings: whether this file wins, or which file overrides.
- **Effective:** `btool --debug`, with the source file of each setting, and Splunk's REST report for one stanza.
  - "Pending" means files changed after splunkd's last start, or Splunk's own restart messages.
  - It shows the service state as Splunk Control last read it.
- **What a setting means:** from that server's own `.spec` file, parsed by OpsX and cached for 6 hours. With no spec
  entry, OpsX says so.
- **Related log lines:** the recent `splunkd.log` lines from the components that act on the open `.conf`.

**Server File Explorer** (ADR-0015, runbook `docs/runbooks/server-files.md`), at Platforms › Server files (Explorer,
Access), for **any registered Linux server**:
- a separate agent, `opsx-fsread` + `fsread.py`, through SSM document `OpsX-FileRead` (or SSH user `opsx-fsread`, with
  a forced command and no sudo);
- it always reads as the unprivileged user `opsx-fsread`. Started as root by SSM, it drops privileges itself and
  refuses to run as root.
- **Scope:** set in `/etc/opsx/fsread.conf` (`ROOTS`, `DENY`, `HIDDEN`); `/proc`, `/sys`, `/dev` and `/run` are always
  excluded.
- **Wider access:** only through explicit groups (`adm` on the lab); root-equivalent groups are refused by the
  installer.
- **Never shown:** shadow and sudoers files, private keys and key stores, cloud and tool credential files, and shell
  histories.
- **Secret values hidden** on the server: conf, YAML, `.env`, JSON, `user:password@` in URLs, PEM blocks.
- **Marked plainly:** permission-denied and special files.
- **Binary files:** type and details only.
- **Search:** by name, bounded.

**Shared across both explorers:**
- one shared explorer component (`FileExplorer` in `web/src/app/pages/SplunkConfig.tsx`) in two modes;
- links from investigations ("Configuration to check", by problem kind) and from the Splunk environment and EC2
  Resource 360° pages;
- **Save as evidence:** a file excerpt or an effective view, re-read on the server by OpsX and stored immutably with its
  hashes in `situation_evidence`;
- a customer filter;
- every read audited.

**Controlled editing** (P4.4, ADR-0014 addendum):
- drafts, side-by-side diff, lint, `btool check` before and after;
- an operation `splunk.config.apply` (and `splunk.config.rollback`) through a third, separate apply step,
  `opsx-splunkconf-apply` with SSM `OpsX-SplunkConfigApply`;
- approved SHA-256 or refused, backup, atomic write, read-back;
- no secrets allowed in drafts.

**Status: Deferred and off** by the owner (Phase 4 is read-only). It was never run on a real server, and the apply step
isn't installed on the lab.

**Connections fix** (`1153a54`):
- AWS rejected the reader's `{1,2000}` pattern: the SSM agent's Go regex engine allows at most 1,000 repeats;
- the Connection Doctor checked `OpsX-Diagnostic` instead of the configured document;
- connections couldn't be edited. They now can (`PUT /api/connections/:id`), keeping bindings and secrets.

**Phase 4 status:**
- **Read-only foundation: Lab-verified (partly).** The readers are installed on Splunk 01, the three SSM documents
  exist, and the owner browsed files. Final acceptance is open.
- **Since `7400400` (setting meanings, service state, related logs, evidence, customer filter, polish):** Implemented,
  not lab-verified. **The readers on the lab must be reinstalled** to get `etc/system/README` access and the faster
  reads.

### 2.6 Earlier OpsX capabilities that must keep working

They came from `main`, and the V3 web app gives each one a home (`docs/rebuild/FEATURE_PARITY.md`, 108 rows):
- customers and services; approved baselines from discovery;
- telemetry freshness, volume, quality and forwarders; scheduled-search health;
- ingestion and licensing;
- investigations, recovery verification and evidence;
- AWS account and resource discovery, Resource 360°, topology;
- AWS operations with approvals, recovery, and cost (Cost Explorer, budgets, Cost Optimization Hub);
- change management with email approvals (the email only opens OpsX);
- Workflow Studio: allowed commands, SSM/SSH diagnostics, playbooks, approvals;
- audit log and activity log; roles and sessions; reports and KPIs; the lab regression runner.

---

## 3. Implementation details

### 3.1 Where to look
- **`docs/CODE_MAP.md`:** URL → page → API → server file, and step-by-step recipes. Update it with every new or moved
  file.
- **`docs/architecture/REPOSITORY_MAP.md`:** per area, the page, server files, API and tests.

### 3.2 Phase 2–4 modules

| Area | Server | Web | Tables (migration) |
|---|---|---|---|
| Operations engine (AWS + Splunk) | `operations/{policy,planning,run,store,override}.ts`, `operations.controller.ts`, `operator.ts` | `pages/AwsControl.tsx` (operation drawer, used everywhere) | `operations`, `operation_approvals`, `operation_policies`, `operation_settings` (`202612061000…`, `202612101000_admin_override`) |
| Splunk control | `operations/splunk-control{,.controller}.ts`, `splunkctl-install.ts`, `splunkctl-bundle.ts` (generated) | `app/pages/SplunkControl.tsx` | `splunk_controls` (`202612081000`) |
| Search Studio | `search-studio/*` | `app/pages/SearchStudio.tsx` | `splunk_search_access`, `spl_searches`, `spl_search_versions`, `spl_runs` (`202612091000`) |
| Configuration Explorer | `splunk-config/{protocol,channel,config.controller,spec,evidence,evidence.controller}.ts` | `app/pages/SplunkConfig.tsx`, `SplunkConfigExtras.tsx`, `ConfigLinks.tsx`, `app/conf-text.ts`, `app/config-hints.ts` | `splunk_config_access` (`202612111000`), `situation_evidence` (`202612141000`) |
| Config editing (deferred) | `splunk-config/{change,config-change.controller}.ts` | `app/pages/SplunkConfigEdit.tsx` | `splunk_config_drafts`, columns `edit_roles`, `applier_connection_id` (`202612121000`) |
| Server files | `server-files/*` | `app/pages/ServerFiles.tsx` (+ shared `FileExplorer`) | `server_file_access` (`202612131000`) |
| Connection edit + Doctor | `setup/connections.controller.ts` (`PUT`), `execution/ssm-documents.ts` | `pages/Connections.tsx` (`NewConnection` in edit mode) | — |
| Navigation | — | `app/nav.ts`, `crumbs.tsx`, `AppShell.tsx` | — |

### 3.3 Server-side agents

They live in `deploy/`. `deploy/splunk-control/bundle.sh` bundles them into
`server/src/operations/splunkctl-bundle.ts`, because the API image only contains `server/`. **After editing any agent
file, run `bundle.sh`**: a test fails while the bundle is out of date.

| Folder | Files |
|---|---|
| `deploy/splunk-control/` | `opsx-splunkctl`, `install.sh` (also installs the config reader with `--config` and the apply step with `--apply`), `OpsX-SplunkControl.ssm.json`, tests |
| `deploy/splunk-config/` | `opsx-splunkconf`, `opsx-splunkconf-apply`, `splunkconf.py`, two SSM documents, `test-splunkconf.sh` |
| `deploy/server-files/` | `opsx-fsread`, `fsread.py`, `install.sh`, `OpsX-FileRead.ssm.json`, `test-fsread.sh` |

**Wire protocol** (both readers):
- the request is one verb plus one base64url JSON argument, each single-quoted by OpsX;
- the answer is one line, `OPSXCONF1 …` or `OPSXFS1 …`, holding base64(zlib(JSON));
- exit codes: 2 refused, 3 not set up, 4 failed.

### 3.4 Dependencies
- No new runtime dependency was added in Phases 1–4. `elkjs` was approved earlier.
- **Ask before adding any dependency.**
- The web bundle is about 2.5 MB plus `elk` at about 1.5 MB, with no code-splitting (technical debt).

---

## 4. AWS and Splunk integrations

### 4.1 Lab

From the owner. Check these before relying on them.
- **Region:** `eu-north-1`.
- **OpsX app server:** `172.31.1.37`. The repository is under `~/OpsX`. The UI is reached at `http://localhost:15180`
  through an SSH tunnel.
- **Splunk 01 – Aster:** `172.31.26.224`, EC2 `opsx-splunk-01`.
- **Splunk-02 – Cedar:** also registered.
- **Connections** (Q4, 23 Nov, plus later additions):
  - Splunk 01 – Aster and Splunk-02 – Cedar;
  - AWS lab (read-only, instance role);
  - Lab billing;
  - AWS change (routine);
  - three SSM connections for Splunk 01, below.

### 4.2 The execution channels

Each one is separate, so one channel's rights never reach another.

| Channel | SSM document | SSH user | Program on the server | Reads or acts as | Can do |
|---|---|---|---|---|---|
| Diagnostics (Workflow Studio) | `OpsX-Diagnostic` | `opsx-diag` | `runuser -u opsx-diag` + approved command rules | opsx-diag | allow-listed read commands |
| Splunk control | `OpsX-SplunkControl` | `opsx-splunkctl` | `/usr/local/bin/opsx-splunkctl` | root wrapper, fixed verbs | `status`, `start`, `stop`, `restart`, `logs N`, `uname -s` |
| Splunk config reader | `OpsX-SplunkConfig` | `opsx-splunkconf` | `/usr/local/bin/opsx-splunkconf` + `/usr/local/lib/opsx/splunkconf.py` | the Splunk user | `info`, `list`, `read`, `find`, `stat`, `btool`, `check` |
| Splunk config apply (**deferred, not installed**) | `OpsX-SplunkConfigApply` | `opsx-splunkapply` | `/usr/local/bin/opsx-splunkconf-apply` | the Splunk user | `stage`, `apply`, `restore` (local `.conf` only) |
| Server file reader | `OpsX-FileRead` | `opsx-fsread` | `/usr/local/bin/opsx-fsread` + `/usr/local/lib/opsx/fsread.py` | `opsx-fsread` | `info`, `list`, `read`, `find`, `stat` |

**Setting up a channel:**
1. Paste the install command from the UI on the server.
2. Create the SSM document from the JSON in `deploy/`. Patterns must keep repeat counts at 1,000 or less.
3. Give OpsX's SSM role `ssm:SendCommand` on that document for the instance. Add `ssm:GetCommandInvocation` and
   `ssm:GetDocument`, and `ssm:DescribeInstanceInformation` for the Doctor. Control is also scoped by the tag
   `opsx-splunk-control=enabled`.
4. Add a connection with that document, chosen from the list.
5. Bind it to the server in Automation › Access › Servers & access, then run Check access.
6. Connect it in the feature's Access view and pick the roles.

**The Connection Doctor** (`execution/ssm-documents.ts`) checks the configured document's content:
- that it runs the right program;
- that its pattern accepts what OpsX sends and refuses the rest;
- that its name matches its content.

**Connection edits** are refused if they would move a connection that a set-up relies on off its own document or user.

### 4.3 Approval workflow

**How an operation flows:**
1. An operation row is created with a preview and the state hash of the target.
2. `decide()` checks the policies. The actions in `ALWAYS_APPROVE` (`operations/policy.ts`) never pass without an
   approver: EC2 tags, stop and reboot; Splunk stop and restart; macro changes; config apply and rollback.
3. Approvals are made in the operation drawer (`/api/aws/operations/:id/approve`). Nobody approves their own request.
   An admin may use an Admin Override only where ADR-0013 allows it.
4. Critical risk needs two approvers, each confirming with their password.
5. Production needs an approved change request.
6. The operator rechecks the policy, the requester's role, the set-up and the override validity, then the state hash.
   Then it executes and verifies.
7. The result is `failed` or `unknown` unless what OpsX reads back proves success.
8. Every step is audited and shown in Changes › Operations.

**Separately:** workflow approvals and change requests keep strict two-person separation, with no override.

### 4.4 AWS reads and cost
- **AWS reads:** `aws-collector` with the read-only role.
- **AWS operations:** the change role `OpsX-Operator-Routine`.
- **Billing:** a separate billing connection (`server/src/aws/billing.ts`, `cost-analysis.ts`, `tag-rules.ts`). Every
  Cost Explorer call takes one unit of a daily request budget, because Cost Explorer charges per request.

---

## 5. Development history

### 5.1 Key commits on `rebuild/opsx-v3`

| Commit | What |
|---|---|
| `aed3718` … `9a69dc0` | V3 milestones 1–9 (design system, shell, every workspace), 24–25 Nov |
| `4aca487`, `fa2659c`, `7225b70` | One open-problem definition (P0, R15); AWS counted once |
| `d9334a3`, `cc17ca0`, `c5f7ac6` | Ten-section navigation; design language across the shell |
| `ecd2564`, `fe8dfec` | Tags, stop and reboot always need an approver (Q7, Q8) |
| `1273a2a`, `e06b986` | Phase 1: one navigation registry |
| `2a1befc`, `8be5821`, `ad13b67` | Phase 2: Splunk Control Center |
| `7a22146` | Phase 3: Search Studio and macros |
| `0368cb1` | One-paste Splunk server installer |
| `e4c0f9b` | Admin Override (ADR-0013) |
| `765f19f` | Phase 4 read-only Configuration Explorer (ADR-0014) |
| `54be873` | P4.4 controlled editing (now deferred and off) |
| `1153a54` | Connection edit; Doctor checks the configured document; valid SSM patterns |
| `2ac927d` | Server File Explorer (ADR-0015) |
| `64c7e5f` | Owner decision: Phase 4 is read-only |
| `df0359b` | Links from investigations and 360° pages |
| `f6c7167` | Owner decision: no browser test runner (Q13) |
| `7400400` | Setting meanings, service state, related logs, evidence, customer filter, polish |

### 5.2 Important decisions and their reasons

| Decision | Why |
|---|---|
| Fixed programs on servers, one channel per purpose (ADR-0011, 0014, 0015) | No shell and no free-text commands: a compromised OpsX or a stolen connection can do only what that one program allows. Read, control and write never share rights. |
| The program on the server is the security boundary (path checks, secret masking, privilege drop happen there) | OpsX checks too (defence in depth), but secrets must never leave the server, and the OS must enforce what OpsX can read. |
| Readers run unprivileged (the Splunk user, or `opsx-fsread`) | "Scope /" never means root: OpsX sees what that user may see. Wider access is a visible, deliberate group grant. |
| Operations through one engine with `ALWAYS_APPROVE`, state hash and read-back | One audit trail, one approval queue. Nothing runs on stale previews. "Submitted" is never "succeeded". |
| Admin Override is narrow (ADR-0013) | The owner tests alone as admin. Production and critical actions still need a second person, enforced in three places including the database. |
| Editing deferred (owner, 29 Nov) | Read-only first. Writes to Splunk configuration need the owner's go-ahead. |
| Evidence is re-read by OpsX and immutable | Evidence must prove what the server said, not what a browser sent. |
| Setting explanations only from the server's own `.spec` files | Reliable and version-correct; no invented explanations. |
| No browser test runner (Q13) | The owner prefers unit tests plus manual checks on the server, with no new dependency. |
| Splunk Cloud unsupported for control, config and files | No service or file-system access there. |

### 5.3 Problems found along the way
- **AWS rejected `{1,2000}`** in the SSM document pattern (Go regex limit of 1,000). Fixed with `+`; the program caps
  the length.
- **The Doctor fell back to `OpsX-Diagnostic`**: the form's document field was optional. Fixed: the document is a
  required choice and always saved.
- **Connections couldn't be edited.** Added Edit.
- **The first Splunk explorer was too narrow for the owner.** Added the general Server File Explorer.
- **Minimal Linux images have no `runuser`**, found in a live container test. The file reader now drops privileges
  itself.
- **Nested JSON secrets slipped past masking**, caught by a test before release and fixed.
- **R20 incident:** a wrapper test once ran the real `docker restart opsx-splunk` on the developer machine. The test
  was fixed; the container's state is the owner's decision.
- **Permission denied on `/home/ubuntu/opsx-lab`:** Linux permissions, as designed. An ACL was proposed
  (`setfacl -m u:opsx-fsread:x` on the folders, `r` on the file); its final state is **unconfirmed**.
- **The operation drawer could crash** on previews without `changes` (macro operations). Guarded in `7400400`.

---

## 6. Testing

### 6.1 Automated, at `7400400`

| Suite | Command | Result |
|---|---|---|
| Server (vitest, 63 files) | `cd server && npx vitest run` | 660/660 pass |
| Server types | `cd server && npx tsc --noEmit -p .` | clean |
| Web pure-logic tests | `cd server && npx vitest run --root ../web --globals src/` | 78/78 pass |
| Web build | `cd web && npm run build` | pass (remove `web/tsconfig.tsbuildinfo` before committing) |
| Splunk control wrapper | `bash deploy/splunk-control/test-opsx-splunkctl.sh` | 29/29 |
| Splunk config reader and apply | `bash deploy/splunk-config/test-splunkconf.sh` | 105/105 |
| Server file reader | `bash deploy/server-files/test-fsread.sh` | 64/64 |

### 6.2 Checked by the developer on throwaway stacks (not the lab)
- Every migration on a throwaway Postgres 17, with constraint checks.
- The Splunk reader on a throwaway `splunk/splunk` 10.6 container (Splunk never started):
  - btool, masking, links, output sizes;
  - a real 237 KB `inputs.conf.spec` read in 4 windows and parsed (565 entries).
- The apply step: stage, a stale hash refused, apply, `btool check`, restore, a new file.
- The file reader: install, the privilege drop, `/etc/shadow` and `*.key` refused, a secret hidden, an `adm`-group log
  readable, permission denied shown, `/proc` excluded, uninstall.

### 6.3 On the lab (owner)
- **Phase 2:** start, stop, restart, status, logs, SSM, policies, Admin Override. **Accepted.**
- **Phase 4:** readers installed on Splunk 01; `OpsX-SplunkControl`, `OpsX-SplunkConfig` and `OpsX-FileRead` created;
  the file explorer browsing. **Lab-verified, partly.**
- **Phase 3:** access configured. Not all acceptance tests confirmed.
- **Phase 1:** server pass 28 Nov. Recheck of N15–N18 open.

### 6.4 Not verified on the lab
- btool and the Effective view on the real Splunk, including the REST "Splunk reports" comparison and pending changes.
- Everything from `df0359b` and `7400400`: links, setting meanings, service strip, related logs, evidence, customer
  filter, keys.
- Role access across Engineer, SOC Lead and Admin, with Viewer blocked, for the explorers.
- That Splunk Control and Search Studio still work after Phase 4.
- Editing (deferred) and the SSM transport of write chunks.
- The `/home/ubuntu` ACL change.

---

## 7. Unfinished work, known issues, technical debt

### 7.1 Phase 4: to finish (priority order in §9)
1. **Reinstall both readers on the lab** with the current install commands, then run the acceptance list
   (`docs/rebuild/PHASES_2_5.md` Phase 4, and §6.4 above).
2. **Owner UI feedback: one customer-based workspace.** Combine the Configuration Explorer and Server files into one
   workspace: *Customer → Server → Files → Configuration / Diagnostics / Evidence*. There should not be two competing
   file experiences for the same customer and infrastructure. Splunk-only abilities (btool, Effective, setting
   meanings, related Splunk logs, the deferred Changes) become tabs that appear when the server hosts a connected
   Splunk.
   - **What exists to build on:**
     - one explorer component in two modes (`FileExplorer`);
     - one API shape (`list`, `file`, `find`, `check`, `evidence`) under `/splunk/config/:id` and
       `/server-files/:id`;
     - customer on both target lists;
     - Splunk config targets carry `serverId` and `instanceId`.
   - **Keep the two readers separate on the server:** they differ in privilege and scope by design. The consolidation
     is navigation and UI, not merging agents.
   - **Design questions for the owner first:**
     - where it lives in the navigation;
     - what "Diagnostics" contains (service state, related logs, Splunk Control status);
     - whether Search Studio links in.
3. **Confirm the `/home/ubuntu/opsx-lab` permission state** (ACL), or decide it stays locked.
4. **Q11 and Q12 decisions:** roles per Splunk and server; the file reader's scope and groups; whether more protected
   paths are needed (for example application folders with customer data).

### 7.2 Phase 2 UX (owner feedback, open)
1. Service status should update automatically, in near real time. Today it needs a manual read or uses the last
   stored status.
2. Operation progress should refresh without manual checks. The drawer polls every 3 s, but the Control view and lists
   don't.
3. Set-up needs too many steps: IAM, SSM document, connection, binding, set-up, policy.
4. A guided set-up should do the safe parts automatically. Candidates: create the SSM documents through the API with
   owner-approved permissions; create the connection and binding in one flow; check each step. **Changes to IAM or AWS
   need approval.**

### 7.3 Other phases
- **Phase 1:** recheck N15–N18 (R19). Collect the owner's examples of what they dislike and redesign from them.
- **Phase 3:** confirm the acceptance tests. Q10: macro token with `admin_all_objects`, roles, limits.
- **Earlier open issues:**
  - R18: `opsx-splunk-02` attributed to the wrong customer;
  - R10: Splunk role missing `license_read`;
  - R9: lab scenarios not rerun;
  - R13: vitest dev advisory;
  - R12: no ESLint (browser tests decided against in Q13).

### 7.4 Security items
- **R14 (must fix before any real use):** the temporary sign-in switch `OPSX_DEV_AUTO_LOGIN` is still in the code.
  - Where: `server/src/auth/dev-login.ts`, `guard.ts`, the banner in `web/src/app/AppShell.tsx`, and the compose line.
  - It is refused unless `OPSX_BIND=127.0.0.1`. Unset it on the server and remove the code before OpsX holds anything
    real.
- **No per-user customer scope:** access to the explorers is per Splunk or server, per role.
- **Editing code is present but dormant.** Keep it off: no apply step installed, no edit roles, no
  `splunk.config.apply` policy.
- **Evidence is immutable,** with no delete path. Decide later whether admins need a recorded removal.

### 7.5 Technical debt
- `web/src/app/pages/SplunkConfig.tsx` is about 1,660 lines; split the explorer, Effective and Access into their own
  files.
- `web/src/pages/AwsControl.tsx` (about 1,660 lines) is an old-style page whose operation drawer is used everywhere.
  Move the drawer to the V3 design.
- Old pages under `web/src/pages/` still render inside `.legacy` wrappers.
- No code-splitting: one 2.5 MB bundle.
- The in-memory caches (folder listings 30 s, spec files 6 h) are per API process and lost on restart. That's fine, but
  know it.
- `docs/rebuild/` Gate 0 documents describe the `opsx-next` plan; some reading-order text is historical.
- The readers can't read app-shipped `.spec` files (`etc/apps/*/README`) for explanations; only `etc/system/README`.

---

## 8. Deployment: run, update, troubleshoot, recover

Without damaging data.

### 8.1 Never
- Never `docker compose down -v`, `docker volume rm`, or deleting `deploy/.env`.
  - `db_data` holds everything.
  - `deploy/.env` holds the database password and the **master key**. Without it, stored secrets can't be decrypted.
- Never reset Splunk data, Docker volumes, BOTSv3 or lab queues.
- Never push to `main`.

### 8.2 Update the lab (the owner does this; ask first)

```bash
cd ~/OpsX
git status                      # must be clean; stop if not
cli/opsxctl backup              # pg_dump to deploy/backups/ (keep the master key separately)
git fetch origin && git checkout rebuild/opsx-v3 && git pull --ff-only
docker compose -f deploy/docker-compose.yml up -d --build   # migrate runs first; migrations are additive
cli/opsxctl status && cli/opsxctl doctor
cli/opsxctl logs api            # or migrate, worker, operator, aws-collector, web
```

Then open the UI and check the pages you changed. Agent changes need the install command pasted again on the target
server.

### 8.3 Troubleshoot

| Symptom | Look at |
|---|---|
| `migrate` failed | `cli/opsxctl logs migrate`; fix forward with a new migration, never edit an applied one |
| API 5xx | `cli/opsxctl logs api` |
| An operation is stuck | `logs operator`; Changes › Operations shows its steps; the operator resumes "verifying" by reading back only |
| A reader errors in the UI | Run the Connection Doctor on its connection (document content and pattern); Check access on the server binding; then **Check reader** in the Access view; on the server, run the program by hand: `sudo /usr/local/bin/opsx-fsread info e30` |
| AWS rejects an SSM document | A pattern repeat count over 1,000 |

### 8.4 Roll back
- **Code:** `git checkout <previous-commit>`, then `up -d --build`. Migrations are additive, so old code runs on the
  newer schema.
- **A migration:** each one's header has rollback SQL. Run it only with the owner's approval, after a backup.
- **Restore a database:** from a `pg_restore` dump in `deploy/backups/`. It is manual; `opsxctl` has no restore. Do it
  only with the owner, on a stopped stack, with the same master key.
- **Agents:** `sudo bash /root/opsx-setup/install.sh --uninstall` (Splunk control, config reader and apply), or
  `sudo bash /root/opsx-fsread-setup/install.sh --uninstall` (file reader). Both keep `*.bak-<time>` copies.

### 8.5 Developer environment

The previous setup:
- a WSL worktree `~/OpsX-v3` on the branch, separate from the `~/OpsX` main checkout;
- tests run locally;
- the owner pulls and tests on the lab server;
- `web/scripts/readonly-proxy.ps1` serves a local build against the owner's tunnel, for read-only checks.

---

## 9. Where the next developer should start

1. Read this file, then `AGENTS.md`, `CLAUDE.md`, `docs/CODE_MAP.md`, `docs/rebuild/OPEN_ISSUES.md`,
   `docs/rebuild/PHASES_2_5.md`, `docs/rebuild/V3_PROGRESS.md` (rows P2 onward) and ADR-0011 to ADR-0015.
2. Check out `rebuild/opsx-v3` at `7400400` or later, and run every suite in §6.1. Compare the claims here with the
   code.
3. With the owner, on the lab:
   - reinstall both readers;
   - run the Phase 4 acceptance list and the regressions (Splunk Control status, one Search Studio run);
   - record the results in `V3_PROGRESS.md` and `OPEN_ISSUES.md`.
4. Fix what that finds.
5. Agree the design of the **customer-based workspace** (§7.1-2) with the owner, then build it as navigation and UI on
   the existing explorer and APIs.
6. Phase 2 UX: auto-refreshing status and progress, then the guided set-up (approval needed for anything touching IAM
   or AWS).
7. Close Phase 1 (R19 recheck, the owner's examples) and Phase 3 acceptance.
8. Before any real use: R14 (remove the dev auto-login).
9. Only then, and only with the owner's go-ahead: Phase 5.

---

## 10. Phase 5: Cloud Financial Intelligence (planned, not started)

**Do not start without the owner's approval.** Scope from `docs/rebuild/PHASES_2_5.md`:
- actual charges and history;
- credits applied, remaining credits and expiry *only where AWS returns them* (otherwise "unavailable");
- budgets and remaining budget;
- forecasts labelled as estimates; an estimated payable amount;
- trends and comparisons;
- drill-down by account, region, service, resource and usage type;
- customer allocation by verified attribution rules, with shared and unattributed costs separate;
- explanations of increases backed by AWS evidence;
- savings with stated assumptions;
- data freshness and billing delay always visible.

**Home:** Platforms › AWS › Cost, rebuilt in place.

**Rules:**
- AWS cost, customer charge, remaining credit and remaining budget are different numbers. Never combine or guess them.
- Reuse `billing.ts`, `cost-analysis.ts`, `tag-rules.ts` and the inventory's customer links. No second collector.

**Verify before starting:**
1. The current Cost page and the billing connection work on the lab: Cost Explorer reads, budgets, forecast, Cost
   Optimization Hub, and the daily request budget.
2. Current Cost Explorer API pricing (paid per request, each page counts), and an agreed polling frequency.
3. What the lab account actually returns for credits (record type `Credit`). Remaining balance and expiry may not be
   available through the API.
4. Fix the attribution mismatch (R18) first, so customer allocation starts from correct rules.
5. IAM: the billing role's permissions (`ce:*` reads, `budgets:View*`, `cost-optimization-hub:List*`, `freetier`)
   against `BILLING_ACTIONS` in `billing.ts`.

**Recommended order:**
1. A data inventory: what each AWS API returns on the lab, with its freshness.
2. Actual cost, trends and drill-downs, from the existing reads.
3. Budgets and forecasts, labelled.
4. Credits, where available.
5. Attribution, shared and unattributed.
6. Increase explanations with evidence.
7. Savings with assumptions.

---

## 11. Future roadmap and what stays postponed

- **Phase 6, Environment Portability and Disaster Recovery: postponed.** No implementation or architectural commitment
  is authorized.
- **Editing Splunk configuration (P4.4): deferred.** Turning it on needs the owner's go-ahead: install `--apply`, create
  the `OpsX-SplunkConfigApply` document, set edit roles and an operation policy.
- **Later:** Microsoft Sentinel / Azure and Splunk Cloud adapters (master plan Gate 5); scale, safety and onboarding
  (Gate 7).
- **Before production:** R14 removed, a security review, the owner's approval (`AGENTS.md`).

---

## 12. Never change without the owner's approval

- **Branches:** `main` (no merge, push or direct commit); tags `v1-prototype` and `v1-botsv3-historical`.
- **Data:** customer data, connections, credentials, audit and activity history, `deploy/.env`, the master key, the
  `db_data` volume, Splunk data, BOTSv3, lab queues and checkpoints.
- **Infrastructure:** AWS infrastructure, IAM roles and policies, SSM documents on the lab, and Linux permissions or
  ACLs on lab servers.
- **Approval system:** the approval rules (`ALWAYS_APPROVE`, policies, the Admin Override rules and database trigger,
  two-person rules for workflows and change requests).
- **Agents:** the server agents' safeguards: allow-lists, protected names, secret masking, the privilege drop, the
  refusal of root, the fixed verbs.
- **No new channel:** no unrestricted root access, and no free-text remote command execution.
- **Editing:** turning editing on (apply step, edit roles, `splunk.config.apply` policy).
- **New dependencies** (runtime or dev).
- **Deploys and impactful operations:** deploying, restarting lab services, or running stop, restart or apply on lab
  targets.
- **Removing or hiding existing features** (check `FEATURE_PARITY.md` first).
- **Data honesty:** showing simulated or estimated values as real.

---

## 13. Document map
- **This file:** the handover.
- **`docs/rebuild/V3_PROGRESS.md`:** what was built, with evidence.
- **`docs/rebuild/OPEN_ISSUES.md`:** risks, decisions, defects.
- **`docs/rebuild/PHASES_2_5.md`:** phase scope and status.
- **`docs/rebuild/SHIFT_HANDOFF.md`:** per-shift notes.
- **Decisions:** `docs/decisions/ADR-0011` to `ADR-0015`.
- **Runbooks:** `docs/runbooks/{splunk-control,search-studio,splunk-config,server-files,run-opsx,remote-commands}.md`.
- **Maps:** `docs/CODE_MAP.md`, `docs/architecture/REPOSITORY_MAP.md`, `docs/rebuild/NAVIGATION_MAP.md`.
- **Capabilities:** `docs/rebuild/FEATURE_PARITY.md`, `FEATURE_REGISTER.md`.
