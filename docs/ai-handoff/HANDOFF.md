# OpsX · Complete handoff (2026-11-08)

Everything a new Claude account (or a new engineer) needs to continue OpsX without the earlier conversations:
the repository, the platform, what is built and verified, what is left, the working rules, the AI setup (skills,
rules, hooks, memory) and the test kit. Internal document: the repository is private.

Start here, then read in this order: `CLAUDE.md` → `AGENTS.md` → `docs/ROADMAP.md` → `docs/UI_GUIDE.md` →
`docs/WORKFLOW_STUDIO_DESIGN.md` → `docs/AWS_OPERATIONS_DESIGN.md` → `docs/ai-handoff/memory/` (the working rules
learned with the owner).

---

## 1. What OpsX is

A self-hosted **SOC Engineering Operational Control Platform** for Beyon Cyber's SOC engineering team.

> For every customer and every managed service: are we delivering what we promised, and what evidence proves it?

- Every 5 minutes it checks each customer's **dedicated Splunk** (one Splunk per customer): are the expected hosts,
  indexes and log types arriving, on time, in normal volume, well-formed; is Splunk itself healthy; are scheduled
  searches running; is ingestion inside the approved daily allowance.
- When something fails it opens an **issue**, groups related alarms into a **situation** with a probable cause,
  shows impact and evidence, and closes only after **verified recovery** (3 healthy checks).
- It reads **AWS** (EC2, EBS, CloudWatch) read-only, and since 2026-11-07 has **Workflow Studio**: engineers build
  their own diagnostic workflows visually and run them against any authorized target.
- It is **not** a SIEM, ticketing tool or auto-fix engine. It never changes customer systems (ADR-0009).

Rules it never breaks (from `CLAUDE.md` / `docs/ROADMAP.md`):
1. No data ≠ Healthy. Missing evidence is Unknown, never green; a missing value is never 0.
2. Integration down ≠ customer down.
3. Condition (Healthy / Degraded / Broken / Unknown) and evidence quality are separate.
4. A cause is a hypothesis until an engineer confirms it.
5. Acknowledged ≠ recovered; recovery needs fresh evidence.
6. No AI decides health.
7. No fake data in the product. Test data only on throwaway stacks.

---

## 2. Repository

| Item | Value |
|---|---|
| GitHub | `https://github.com/WaleedAlBalushi/OpsX` (private) |
| **Active branch** | **`rebuild/v2`**: all current work. Push only here. |
| `main` | Old line (last at `358fb8d`). Kept unchanged until the owner says "merge it"; then fast-forward `main` to `rebuild/v2` and remove other branches |
| Tag `v1-prototype` | The original v1 prototype (removed from the v2 tree) |
| Dev folder (WSL) | `~/OpsX-v2` = git worktree on `rebuild/v2` |
| `~/OpsX` (WSL) | v1 working copy on `main` with old uncommitted v1 changes. **Don't touch it.** Its 17 unpushed `.md` files were copied to `docs/archive/v1-unpushed/` on 2026-11-08 |
| AWS server | OpsX runs on EC2 `opsx-platform` (`i-0a828f3c47457b734`, eu-north-1, private IP 172.31.1.37, user `ubuntu`). Repo cloned as `~/OpsX`, updated with `cd ~/OpsX && git pull && sg docker -c "cli/opsxctl start"`. Reached through an SSH tunnel; Claude has no access to it: the owner runs commands there and pastes the output |

### Layout

```
server/            NestJS API + assurance worker + workflow runner (TypeScript)
  src/assurance/   checks, runner, discovery, situations, topology, telemetry views, reports, KPIs, delivery proofs
  src/connectors/  Splunk REST client (pinned certs), Splunk reads (bounded SPL), splunkd log, blind spots
  src/aws/         AWS Stage 4a: auth (default chain / assume role), reads, doctor, inventory, selftest
  src/workflows/   Workflow Studio engine, node registry, nodes/, targets, safe SPL, API
  src/auth, security, admin, setup   login, MFA, roles, audit, sealed secrets, signing, connections + doctor
  src/worker.ts    assurance jobs (checks every 1–5 min, health, discovery, AWS reads last)
  src/workflow-runner.ts   separate process for custom workflows
  migrations/      SQL migrations, applied in name order by the migrate container
web/               React 19 + Vite, OpsX design system (console/ds.tsx, console/deck.tsx, console.css)
cli/opsxctl        install / start / stop / status / logs / doctor / aws-check / backup
deploy/            docker-compose.yml (db, migrate, api, worker, workflow-runner, web), smoke-test.sh
docs/              roadmap, UI guide, designs, ADRs, runbooks, progress notes, this handoff
.claude/skills/    OpsX's own Claude skills (connector, assurance check, UI page, migration, install CLI, release)
```

### Stack
PostgreSQL (system of record, ADR-0002) · NestJS · React 19 + Vite · Docker Compose · `@xyflow/react` 12.12.0
(workflow canvas) · AWS SDK v3 clients `client-ec2`, `client-cloudwatch`, `client-sts` 3.1156.0 (pinned).
Fonts and colours: Titillium Web / Kanit / Geist Mono; navy background, teal `--primary` (#00b0b9); light + dark.

### Commands
```bash
cli/opsxctl init | start | stop | status | logs <svc> | doctor | aws-check REGION [ACCOUNT] | backup
cd server && npm run build && npm test     # API, worker, runner + unit tests (317 tests)
cd web && npm run build && npm test        # web (13 tests)
deploy/smoke-test.sh                       # end-to-end on a throwaway stack
```
Server conventions: every route is denied unless `@Public()`; writes need header `X-OpsX-Request: 1`; roles with
`@Roles()` (viewer, engineer, soc_lead, admin). A milestone is done only with its docs (`docs/progress/`,
`docs/ROADMAP.md`, `docs/ASSURANCE_CHECKS.md`). The code map is `docs/CODE_MAP.md` (quick index in `CLAUDE.md`).

---

## 3. The platform: what is built (all on `rebuild/v2`)

### Foundation (Oct 2026)
Login, MFA (TOTP), roles, audit log, sealed secrets (master key in `deploy/.env`), customers, connections with a
Connection Doctor, read-only Splunk connector with certificate pinning, discovery → proposed expectations → engineer
approval (baseline), checks every 5 min (silence every 1 min for Critical/High), issues with verified recovery,
playbooks, change approvals, lab scenarios, Slack notifications.

### Assurance (Nov 1–5)
- **M1 Evidence**: volume within normal, data quality (delay, timestamps, parsing), forwarder connected, data
  pipeline analysis. **M2 Situations**: correlation, probable root cause, causal chain, impact, ruled-out causes.
- **Reporting levels**: source rhythm (Late) + sensitivity level (Critical 10 min / High 30 min / Standard 2 h / Low
  24 h → Not reporting), exceptions instead of automatic lowering.
- **M4**: delivery verification with signed proofs; Assurance KPIs (MTTD, MTTR, verified recoveries, coverage).
- **R1** per host + log type learning (steady / regular / event-driven), security vs health logs.
- **R2** scheduled search health. **R3** known problems ("seen before", whose side). **R4a** service catalog.

### Product direction (Nov 6)
Dedicated Splunk per customer; customer agreements and the KPI page as a main page retired; validate first, then
minimum changes. Engineering workspaces: Topology, Ingestion & Licensing, Splunk Operations, AWS.

### Frontend rebuild and design (Nov 4–7)
"Signal Deck" design language (approved canvas, built with OpsX colours): one question per page, meaning first,
summary then details, real data only, estimates dashed and marked "≈", "no evidence" hatched.
Refinement plan (6 steps, all pushed):
1. **Customer cards** (worst problem, checks bar, per-area state, ingestion meter, 30 days, Open customer; search,
   filter, sort, table above 8) · `9673051`
2. **Customer tabs as summaries**: Telemetry (6 cards incl. Delivery verification), Ingestion, Splunk · `9673051`
3. **Source cards + Source Detail** (`/telemetry/source/:customerId/:type/:name`; a source = host / index /
   sourcetype with all its expectations) · `2ae2419`
4–6. **Matrix** (sized to data, inspector, full key), **Reporting history** (what OpsX observed per gap),
   **Volume & quality**, **Splunk environment cards + page**, **Issues as cards** (probable vs confirmed cause,
   recovery progress), **ingestion comparison across customers**, topology nodes → Source detail, **Reports** grid,
   text links → buttons, tag hover meanings · `44bea6c`

### AWS Operations, Stage 4a (Nov 7) · `f10f987`
- Credentials from the AWS SDK **default chain** (instance role via IMDSv2) or **assume role** (another account,
  external ID). No static keys. Strictly read-only.
- **Connection Doctor**: credentials → identity (STS) → account matches → Region → each permission (EC2 by DryRun,
  CloudWatch by the smallest read).
- Inventory every 15 min (EC2 instances, EBS volumes), status checks + CloudWatch CPU / network / status-check
  every 5 min, 14-day metrics, only after a passing doctor, last in the worker cycle with its own budget.
- Pages: Overview, Accounts & Regions (connect, doctor, read now), EC2 & Compute, Storage & EBS, Cloud Monitoring.
  VPC (4b) and Change Timeline (5) are placeholders. AWS never makes a customer unhealthy yet.
- **Validated on the Stockholm lab 2026-11-07** with `cli/opsxctl aws-check eu-north-1 251783195338`: every doctor
  step OK; 3 instances (`opsx-platform` t3.small, `opsx-splunk-01` m7i-flex.large running; `opsx-license-manager`
  c7i-flex.large stopped), 3 volumes, CloudWatch points as expected. Role `OpsX-EC2-Role`, IMDS hop limit fine.

### ADR-0009 · Operational control with three capability classes (Accepted 2026-11-07)
1. **Diagnostic**: reads, searches, approved diagnostic commands, configuration, evidence (with limits + audit).
2. **Internal**: findings, evidence, reports, notifications, workflows inside OpsX.
3. **External change**: restart, reconfigure, deploy, delete: **disabled**; needs ADR-0010 + security review.
The monitoring core and System Playbooks stay strictly read-only and independent.

### Workflow Studio, Phase 1 (Nov 7) · `0ee839d` (design) · `59ac7e6` (build)
- Native engine on Postgres; **separate `workflow-runner` container** (SKIP LOCKED queue, heartbeat takeover after
  90 s, kill switch, 90-day retention); React Flow editor at **`/workflows`**.
- Node contract with a class guard (no `change` nodes); reference-only expressions (`{{ nodes.x.output.y }}`,
  `{{ params.p }}`, `{{ target.name }}`); one branch per target, active-port routing, timeouts, retries for
  retry-safe nodes, per-step checkpoints, resume after restart, partial results.
- Nodes: Manual run, If / Else, Set values, Filter list, Merge, Set result, Source condition, Open issues, Create
  finding, Slack message, **Splunk search**, Splunk health, CloudWatch metric, EC2 status checks.
- **Targets**: one / many / all / customer / filter / at run time; customers, Splunk environments, hosts, indexes,
  AWS instances; run-only overrides never change the saved workflow.
- **Run modes**: Dry run (reads nothing), Test run (draft, real data, no findings/messages), Run now (published).
- **Safe custom SPL**: Splunk's own parser (`parse_only=t`, otherwise Splunk runs subsearches!) + read-only
  allow-list at every subsearch level, macros refused, read-only role, OpsX window / rows / runtime limits, 2
  concurrent workflow searches per Splunk.
- Roles: engineers create / edit / test / run; SOC leads and admins publish, enable, disable, delete; admins set the
  kill switch and limits (`/api/workflows/settings`).
- Verified on a throwaway stack + temporary Splunk (see `docs/progress/2026-11-07-workflow-studio-phase1.md`).

---

## 4. What is left

### Waiting on the owner (lab)
- Connect the AWS account in **AWS Operations → Accounts & Regions** (instance role, `eu-north-1`, account ID),
  run the doctor, press Read now, compare EC2 / EBS with the console.
- Build a Workflow Studio workflow on the lab (CloudWatch metric + If / Else on the running instances; Splunk search
  on Splunk 01), Dry run → Test run → publish → Run now, and send screenshots.

### Known open items
- Workflow findings are their own list (`workflow_findings`), not yet in Issues & Investigations.
- The runner uses the same database login as the rest of OpsX; a restricted DB role for it is still to do.
- Splunk role quotas for workflow searches (`srchTimeWin`, `srchMaxTime`, `srchJobsQuota`, `srchDiskQuota`) should be
  added to `docs/runbooks/splunk-setup.md`.
- Inline `earliest=` inside SPL is bounded only by the Splunk role's `srchTimeWin`.
- No per-customer user scoping yet (every signed-in user sees every customer).
- `main` still the old line; merge only on "merge it".

### Done after this handoff (2026-11-08)
Workflow Studio became a general automation platform (`docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md`): loops (U1),
expressions / Transform / Parse text (U2), servers & access (U3), remote commands over SSH and SSM with an allow-list
(U4), HTTP requests and integration packages (U6), policies and approvals (U7), sandboxed Code node. SSM is built but
not yet run against AWS (owner's lab step, `docs/runbooks/remote-commands.md`).

### Next phases
- **Workflow Studio Phase 2**: schedules (cron + time zone, published version), webhooks, OpsX event triggers
  (outbox), switch, loop, parallel, wait, sub-workflows, error branches, reports.
- **Phase 3**: declared HTTP integrations (allow-listed hosts, SSRF blocks), approval node (reuse change
  approvals), **controlled remote diagnostics** behind one adapter interface (AWS SSM likely first for the lab;
  SSH and an agent later; command catalog, never a free shell).
- **Phase 4**: templates, isolated code nodes, analytics. External changes only after ADR-0010.
- **AWS 4b** VPC & networking (configured / measured / inferred kept apart), **Stage 5** AWS issues, topology,
  customer views, reports, CloudTrail change timeline, alarms, AWS Health (needs a Support plan), **Stage 6**
  validation tests (each resource-changing test needs its own approval).
- Ideas parked in `docs/ideas/` (forecasts, packages drive setup, HTTPS + email approval + SSM).

---

## 5. How the owner works (rules for Claude) · full detail in `docs/ai-handoff/memory/`

- Reply in the owner's language; **simple, short answers**; detail only when asked; state confidence.
- **Commit and push only when the owner says "push it".** Push to `rebuild/v2` only. Never `main` without "merge it".
- **Discuss before building**: present the design and questions, wait for agreement (for big items). When a plan is
  approved with "push after each step", push per step with screenshots and test results.
- **No fake data**, no simulated results presented as real. Test data only on throwaway stacks, deleted afterwards.
- **Never** reset Splunk data, Docker volumes, BOTSv3, or queues / spools / checkpoints in `~/splunk-lab`; never
  `docker volume prune`; remove only what a check created, by name. Never print tokens or secrets.
- Read-only integrations; any server command or production change needs a security design and approval. No AWS
  write actions, no EC2 start/stop, no security group changes. Don't expose OpsX publicly.
- Design for **every customer size** (lab is sample data only). One question per page, nothing repeated.
- Build workflow (agreed 2026-11-03): short design review → build → one smoke test at the end → live check on a
  temporary local Splunk (short limits, removed afterwards) → short code review → ask to push.
- Verify on a real (temporary) Splunk before pushing; screenshots of the running app for UI work.
- Keep `docs/ROADMAP.md` current with every milestone, idea or decision.

---

## 6. AI setup to install on the new account

Copies of the owner's Claude Code setup are in `docs/ai-handoff/claude-setup/` (only text files; no secrets).

| What | Copy to | Notes |
|---|---|---|
| `claude-setup/GLOBAL_CLAUDE.md` | `~/.claude/CLAUDE.md` | Global rules: language, toolchain, anti-hallucination, confidence levels, OpsX build workflow |
| `claude-setup/rules/*.md` | `~/.claude/rules/` | Python and TypeScript rules |
| `claude-setup/commands/*.md` | `~/.claude/commands/` | `/agent`, `/docs`, `/review` |
| `claude-setup/agents/*.md` | `~/.claude/agents/` | finance-advisor, midjourney-expert, prompt-engineer, research-synthesizer (not OpsX-related) |
| `claude-setup/hooks/*.sh` | `~/.claude/hooks/scripts/` | session start/end, secret guard on prompts, write guard, bash guard, formatter, etc. Wire them with `settings.example.json` |
| `claude-setup/settings.example.json` | merge into `~/.claude/settings.json` | Hooks and permissions (env removed) |
| `claude-setup/skills/<name>/` | `~/.claude/skills/<name>/` | The `.md` files of the user-level skills. Some skills also had images or scripts that are not copied (see below) |
| `memory/*.md` | `~/.claude/projects/<project-dir>/memory/` | Project memory. `<project-dir>` is the working folder with `/` replaced by `-`, e.g. `-home-<user>-OpsX` |
| `.claude/skills/opsx-*` (in the repo) | nothing to do | Project skills, loaded from the repo automatically |

User-level skills (what each is for, how OpsX uses them is in `CLAUDE.md` "Skills"):
`anti-hallucination` (verify APIs before using), `brainstorm` (big decisions only), `break-ui` (worst-case data),
`code-patterns`, `commit-message` (only on "commit"), `core-protocols` (debugging), `design-taste-frontend` (use its
app-screen rules only), `emil-design-eng` (component polish), `impeccable` (critique / distill / clarify / layout /
polish; its launcher binary and hooks are not installed, never run them), `ponytail` (+ `-audit`, `-debt`,
`-gain`, `-help`, `-review`: smallest change, reviews), `remove-animations`, `review-animations`,
`research-protocol`, `security-audit`, `uv-workflow`.

Not copied (account-level or binary): the `synced` skills that claude.ai syncs to an account (azure-cloud, pdf,
docx, xlsx, pptx, import-memory, built-in-browser, chrome-browser, computer-use, deep-research, grc, eramba,
morning, gpt-taste, stitch-design-taste, design-taste-frontend v1, minimalist-ui, industrial-brutalist-ui,
image-to-code, high-end-visual-design, full-output-enforcement, imagegen-frontend-mobile, redesign-existing-projects,
emil-design-eng): enable them again on the new account. Image and asset files inside `design-taste-frontend` and
`impeccable`: reinstall those skills from their source to get them.

The design canvas the owner approved ("Signal Deck") is a claude.ai artifact:
`https://claude.ai/artifact/WZ5PJoN7LTYr4dLBfcGETe` (owned by the old account; ask the owner to share it).

---

## 7. Test kit (throwaway checks only)

`docs/ai-handoff/test-kit/` holds the scripts used to verify every milestone. **Only for a throwaway stack and a
temporary local Splunk, never on OpsX in use, the lab or `~/splunk-lab`.** Set `KIT` to a scratch folder where you
copy them.

| Script | Does |
|---|---|
| `stack.sh up / web / api / sql / down` | Separate OpsX stack (project `opsx-v2-ui`, port 5191), random secrets, admin + MFA; `down` removes only that stack |
| `connect.sh` | Read-only role and token on the temporary Splunk container `opsx-v2-check-splunk`, connection with pinned certificate |
| `hec.py`, `feed.sh` | Generated test events through HEC (4 hosts, 8 log types; one log type stopped on purpose) |
| `login.sh` | Signs the test admin in again (password + TOTP from the sealed secret) |
| `wf.sh`, `runit.sh` | API helper; run a workflow and print each step |
| `pw.sh`, `shots4.mjs`, `wfui.mjs` | Playwright in Docker: screenshots of any page, and a workflow built through the UI |

Temporary Splunk: `docker run -d --name opsx-v2-check-splunk --memory 3g -e SPLUNK_START_ARGS=--accept-license
-e SPLUNK_GENERAL_TERMS=--accept-sgt-current-at-splunk-com -e SPLUNK_PASSWORD=<random> -e SPLUNK_HEC_TOKEN=<random>
splunk/splunk:latest`, then `docker network connect --alias splunk01 opsx-v2-ui_default opsx-v2-check-splunk`.
Remove with `docker rm -f -v opsx-v2-check-splunk` and `bash stack.sh down`.

---

## 8. Every document

| File | What it is |
|---|---|
| `README.md` | Product overview with diagrams |
| `CLAUDE.md`, `AGENTS.md` | Rules for AI tools, code map, skills to use |
| `docs/ROADMAP.md` | Vision, rules, live status, idea and decision logs, lab |
| `docs/PLAN.md` | Build plan and definition of done |
| `docs/REUSE.md` | What v2 kept from v1 |
| `docs/UI_GUIDE.md`, `docs/DESIGN_PRINCIPLES.md`, `docs/UX_REVIEW.md` | How pages are built, why, and usability findings |
| `docs/INFORMATION_ARCHITECTURE.md` | The one home of every capability |
| `docs/FRONTEND_REBUILD.md` | Frontend batches and status |
| `docs/ASSURANCE_CHECKS.md` | Meaning of every check and status rule |
| `docs/FUTURE_ARCHITECTURE.md` | Agreed future architecture |
| `docs/AWS_OPERATIONS_DESIGN.md` | AWS design + "Stage 4a as built" (IAM policy, hop limit, validation) |
| `docs/WORKFLOW_STUDIO_DESIGN.md` | Workflow Studio architecture, safe SPL, remote diagnostics, decisions |
| `docs/decisions/ADR-0001…0009` | Architecture decisions |
| `docs/runbooks/run-opsx.md`, `splunk-setup.md`, `validation-single-splunk.md` | Run OpsX, set up Splunk roles, validate |
| `docs/progress/*.md` | One note per milestone (2026-10-26 → 2026-11-07) |
| `docs/ideas/*.md` | Parked ideas |
| `docs/archive/v1-unpushed/` | v1 documents that were only on the old working copy |
| `docs/ai-handoff/` | This handoff, the AI setup copies, the memory files, the test kit |
| `.claude/skills/opsx-*/SKILL.md` | OpsX project skills |
