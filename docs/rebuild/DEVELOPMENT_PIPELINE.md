# OpsX development pipeline (mandatory)

Approved by the owner on 24 Nov 2026. Developer 1 and Developer 2 follow it for **every** feature, port, fix,
integration and doc change on `rebuild/unified-soc-platform` and its task branches. It is a working standard, not
a description: each stage ends in evidence written down, and a stage that is not done blocks the next one.

Per task you use three things:
- **This file:** the stages and the rules.
- **`docs/rebuild/TASK_CHECKLIST.md`:** copy it into the task report at `docs/rebuild/reports/`.
- **`scripts/check.sh`:** the automated checks.

## Normal flow (most tasks)

1. Take the idea and the logic from old OpsX (`REPOSITORY_MAP.md` says where), with its tests.
2. Build it on the rebuild branch, using the new design.
3. Run `scripts/check.sh` (`full` before handing over) and check the page in the browser.
4. Commit and push with the owner's OK, plus a short note: what changed, how to test it, and the server commands.
5. The owner pulls and tests on the server and sends back the output or problems. Fix, then repeat from step 3.

The stages below are the detail behind these five steps. Use them fully only for risky changes (classes M, I and O
in §1).

## 0. The pipeline at a glance

| # | Stage | Move on only when | Evidence (in the task report) |
|---|---|---|---|
| 1 | Requirements | Expected behaviour and acceptance criteria are written, and the owner agrees on anything ambiguous | Criteria list, parity rows |
| 2 | Repository investigation | Affected files, tests and dependencies are known; reuse is checked | Files list from the map, "already exists?" answer |
| 3 | Solution design | Simplest correct approach chosen; owner approval for architecture changes | 3–6 line design note, approval link if needed |
| 4 | Implementation | Code done on a task branch, scoped to the design | Diff summary |
| 5 | Code quality | `check.sh` quick passes; self-review done | Check summary, review notes |
| 6 | Automated testing | New and affected tests run and pass; `check.sh full` passes | Summary file, test counts |
| 7 | Security testing | Security list (§3.7) answered for this change | Answers, `/security-review` result if required |
| 8 | Browser testing | Affected pages work in the browser at both widths, with no console errors | Pages, states, widths, console and network result |
| 9 | Server validation | Owner ran the server package; outputs reviewed | Owner's output, verdict |
| 10 | Acceptance | Every criterion met with evidence; owner accepts | Status set to Accepted |
| 11 | Documentation & handoff | Map, parity, handoff and open issues updated | Handoff entry |

## 1. Change classes: which stages apply

Pick the class first. It is the main way to save time: a stage marked "–" is skipped *with the reason written*,
never silently.

| Class | Examples | 3 Design | 5–6 Checks | 7 Security | 8 Browser | 9 Server | Extra |
|---|---|---|---|---|---|---|---|
| **D** Docs only | runbook, map, parity | – | secrets scan | secrets | – | – | — |
| **U** UI only | page, component, chart in `apps/web` | short | quick → full | list | **yes** | at milestone end | skill `opsx-ui-page` |
| **B** Backend / API | `packages/*`, `apps/api`, `apps/worker` | yes | quick → full | list | if visible | at milestone end | contract tests for changed endpoints |
| **M** Database | migration, RLS policy | yes | full (integration mandatory) | list + RLS | if visible | **yes** | skill `opsx-migration`, rollback note |
| **I** Integration (read) | Splunk read, AWS collector, connection doctor | yes | full | full list | if visible | **yes** (live read on the lab) | skill `opsx-connector`; read-only credentials only |
| **O** Write / operation | AWS change, remote command, Splunk change | **owner approval** | full + smoke | full list + `/security-review` | yes | **yes**, on a throwaway lab resource with the owner's go-ahead | only through the operation engine (AGENTS.md) |
| **P** Port from old OpsX | Splunk checks, situations, baselines | yes | full | list | yes | **yes** | baseline from `main` `0d33fee` first (§3.2) |

A task that spans classes takes the strictest column.

## 2. Status words (use only these)

| Status | Means | Set by | Needs |
|---|---|---|---|
| **Implemented** | Code exists on a branch | Developer | Stages 1–4 |
| **Locally Verified** | Automated checks and the relevant browser checks pass on a developer machine | Developer | Stages 5–8 with evidence |
| **Server Verified** | Deployed to the server's test stack; relevant integration checks pass there | Developer, from the owner's server output | Stage 9 with the owner's output |
| **Accepted** | Meets the agreed criteria and the owner approved it | **Owner only** | Stage 10 |

Other words:
- **Blocked:** a stage can't finish. Name the blocker and who clears it.
- **Not tested:** the check did not run. Say why; never fold this into another status.

Rules:
- Never write "done", "works" or "production-ready" for anything below **Accepted**.
- Never write "tested" without the command and its result.
- Local success says nothing about the server.

## 3. Stages

### 3.1 Requirements
- **Do:**
  - Restate the request in 2–4 lines: what changes for the engineer, and what must not change.
  - Write acceptance criteria as checks someone else could run. Example: "Aster's licence page shows the allowance from the agreement, and *Not collected* when the licence read is denied."
  - Name the `FEATURE_PARITY.md` rows the task touches.
- **Use:**
  - The owner's message.
  - `FEATURE_PARITY.md`, `PLATFORM_EXPLORATION.md` (how old OpsX behaves today) and `DECISIONS_FOR_APPROVAL.md`.
- **Verify:** every criterion has a way to be checked (test, browser step or server output).
- **Stop if:**
  - A criterion can't be checked.
  - The request conflicts with an AGENTS.md invariant or an owner decision. In both cases, ask the owner.

### 3.2 Repository investigation
- **Do, in this order, and stop as soon as you have the answer:**
  1. `docs/architecture/REPOSITORY_MAP.md`: the feature → files table and the "where to change X" recipes.
  2. `AGENTS.md`: the layout and the invariants.
  3. The latest `SHIFT_HANDOFF.md` entry and `OPEN_ISSUES.md`.
  4. Only then read the files the map points to, plus their tests. Search the code only for what the map doesn't cover, and add what you found to the map (§3.11).
- **Answer in the report:**
  - Does this already exist, in old OpsX (`main`) or in `opsx-next`?
  - Which web, API, database, integration and test files are affected?
  - What depends on them (regression risk)?
- **Ports (class P):** run the old code's tests first, to get a baseline: in a clone of `main` at `0d33fee`, `cd server && npx vitest run <file>`. Port the tests with the logic. The old checkout `/home/stone/OpsX` is never modified.
- **Stop if:**
  - The affected area is unclear.
  - Two developers would edit the same files. Check the handoff's "files not to edit concurrently".

### 3.3 Solution design
- **Do:**
  - Write 3–6 lines: the approach, the files, what's reused, what's new and why, and the tests to add.
  - Prefer, in this order: reuse an existing function or component, extend it, add new code. Never add a dependency the repository already covers. A new dependency needs a pinned exact version at least two weeks old and a reason in the report.
- **Owner approval is required before coding for:**
  - architecture (new process, new storage, new package boundary);
  - any AWS or Splunk write path;
  - auth or tenancy changes;
  - a new external service;
  - anything that changes a decision in `DECISIONS_FOR_APPROVAL.md`.
- **Stop if:** approval is needed and not given.

### 3.4 Implementation
- **Do:**
  - Work on a short task branch off `rebuild/unified-soc-platform`, named `rebuild/<area>-<task>`.
  - Make the smallest change that meets the criteria. No unrequested features.
  - Write tests next to the code (`*.test.ts` for unit, `*.int.test.ts` for integration).
- **Rules (AGENTS.md):**
  - Every action is authenticated, checked with `can()`, and recorded with `appendEvidence` in the same transaction.
  - Every query goes through `withContext()`.
  - Secrets go through `seal` / `open`.
  - Missing data shows as *Unknown* or *Not connected*, never 0 or green.
- **Skills (load only the one that fits; an OpsX skill wins over a general one):**
  - `opsx-ui-page`: pages.
  - `opsx-assurance-check`: status rules.
  - `opsx-connector`: integrations.
  - `opsx-migration`: database.
  - `opsx-install-cli`: `opsxctl` and the installer.
  - `opsx-release`: releases.
  - Design polish only when a page is being redesigned: `impeccable`, `emil-design-eng`, `break-ui`.
  - The skills currently live in the old repository's `.claude/skills`. They describe `main`'s paths: open issue R11.
- **Stop if:** the change grows beyond the design. Go back to 3.3.

### 3.5 Code quality
- **Run:** `scripts/check.sh` (the quick level: secrets, format, build, unit; about 1.5 minutes). Fix formatting with `npx prettier --write <files>`.
- **Self-review the diff against this list:**
  - correctness and consistency with the architecture;
  - types (no `any`; `unknown` and narrowing instead);
  - Zod validation on every request;
  - meaningful errors, with no stack traces or secrets in responses;
  - one responsibility per module, and no duplicates of an existing helper;
  - API contracts unchanged unless intended (`packages/contracts`);
  - no hardcoded hosts, account IDs, customer names, tokens or credentials;
  - readable names.
- **Before asking to commit or push:** a short `/code-review` of the diff at medium effort, as the owner's build workflow requires.
- **Stop if:** quick checks fail, or the review finds a defect that isn't fixed.

### 3.6 Automated testing
- **Pick the tests the change needs.** A passing build alone never counts.

  | Change | Tests |
  |---|---|
  | Business rule | unit tests, including invalid and edge input |
  | API endpoint | integration tests: success, validation error (400), unauthenticated (401), forbidden role (403), foreign tenant ID (404) |
  | Database | integration tests; the schema test proves RLS on any table with `tenant_id` |
  | Worker activity | run it twice and get the same result (idempotency) |
  | Regression | the existing tests of every affected feature |
  | Startup | `check.sh smoke` once per milestone (it stops the worker mid-run) |

- **Run:**
  - Focused tests while coding (`npx vitest run <file>`).
  - `scripts/check.sh full` before setting **Locally Verified** (adds integration on a throwaway PostgreSQL and the dependency audit; about 3.5 minutes).
  - `scripts/check.sh smoke` before a server package.
- **Evidence:** the summary file `check.sh` writes to `.pipeline/`. Paste it into the report, with the test counts.
- **Stop if:** any step fails or a needed test is missing. A known failing test is fixed or listed in `OPEN_ISSUES.md` with the owner's OK; it is never skipped silently.

### 3.7 Security testing
- **Answer each item in the report: yes, no, or not applicable, with the reason.**
  1. **Least privilege:** new permissions are the smallest needed. AWS reads use the read-only role; changes use the Operator roles only through the operation engine.
  2. **Tenant isolation:** new queries use `withContext()`; the new table has an RLS policy; a foreign ID gets 404 (test).
  3. **Authentication and authorization:** every new endpoint has a `can()` check with a 401 and a 403 test.
  4. **Secrets:** sealed, never logged, never returned and never in evidence; the secret scan passes.
  5. **Input:** Zod on every request. No string-built SQL (parameters only), no shell built from input, and no Splunk query (SPL) built from free input without an allowlist.
  6. **Dependencies:** `npm audit --audit-level=high` passes (part of the full level). New packages are justified.
  7. **Audit:** every user action writes evidence in the same transaction.
  8. **Operations:** any write goes preview → policy and approvals (requester ≠ approver) → precheck → sent once → read-back → evidence. The kill switch is respected.
  9. **Destructive actions:** there is a confirmation step, the role is checked, and nothing destructive runs by default.
- **Use `/security-review`** for classes I and O and for anything touching auth, secrets, connectors, commands or the installer.
- **Never** test a high-risk operation against live infrastructure without the owner's explicit approval, given for that test.
- **Stop if:** any item is "no" without an accepted reason.

### 3.8 Browser testing (classes U, P, and B, M, I when visible)
- **Start the page against the local stack.** Data comes from the running dev stack at `127.0.0.1:5280`; the page is served by Vite, so code changes show without rebuilding images:
  ```bash
  cli/opsxctl status                                   # local stack up? (cli/opsxctl start if not)
  OPSX_DEV_API=http://127.0.0.1:5280 npm run dev -w apps/web -- --host 127.0.0.1   # http://127.0.0.1:5281
  ```
  The final check of a milestone runs on the built app at `:5280` after `cli/opsxctl start` (it rebuilds the images).
- **Check, for every affected page:**
  - the full user workflow;
  - every button, form and link;
  - charts and diagrams against their numbers;
  - each state: loading, empty, error, permission denied, and the read failing (stop the API);
  - desktop width and half-screen (about 960 px);
  - browser console errors;
  - failed network requests.
- **Tools:** the built-in browser in Claude Code (`read_page` / `get_page_text` to check text, screenshots when layout matters, `read_console_messages`, `read_network_requests`), or a normal browser for Developer 2.
- **Test sign-in:** only test accounts on local hosts. Their credentials live in the gitignored `deploy/.env` or are created in the session. Never real accounts.
- **Evidence:** pages, states and widths checked; console result; network result; a screenshot when layout changed.
- **Stop if:** a console error, a failed request, or a broken state. "It looks right" is not a result.

### 3.9 Server validation (the owner runs it)
The developers have no access to the AWS server. The owner runs a **server package** and pastes the output; the developer reviews it.

- **Rules:**
  - Never touch the running `main` deployment (`~/OpsX`, its containers, ports and database).
  - OpsX Next runs as its own compose project (`opsx-next`) in its own folder, on `127.0.0.1:5280` / `:5441`.
  - Check capacity first (`free -h`, `nproc`, `df -h`).
  - Management ports are never opened publicly. Browser access uses an SSH tunnel, for example Termius port forwarding: local 5280 → `127.0.0.1:5280` on the server.
- **Package template (the developer fills it in; the owner runs it):**

  ```text
  Version:        rebuild/unified-soc-platform @ <commit>   (pushed with the owner's OK)
  Purpose:        <what this validates>
  Prerequisites:  Docker, git, ~2 GB RAM and ~5 GB disk free (check below); main's stack untouched
  AWS cost:       <none | estimate, and why>   Resources: <CPU / RAM expected>
  1. Capacity:    free -h; nproc; df -h ~; docker ps --format '{{.Names}} {{.Status}}'
  2. Fetch:       git -C ~/opsx-next fetch origin && git -C ~/opsx-next checkout <commit>
                  (first time: git clone -b rebuild/unified-soc-platform <repo> ~/opsx-next)
  3. Deploy:      cd ~/opsx-next && cli/opsxctl init   (first time only; keep deploy/.env safe)
                  cli/opsxctl start
  4. Check:       cli/opsxctl status; <task-specific read-only checks>
  Expected:       <exact lines that mean success>
  Rollback:       cli/opsxctl stop     (keeps data; main is unaffected)
                  git -C ~/opsx-next checkout <previous commit> && cli/opsxctl start
  Send back:      the full output of steps 1 and 4, and `cli/opsxctl logs api` if anything failed
  ```

- **Developer verifies:**
  - The output matches "Expected".
  - The logs have no errors.
  - Integration reads give real lab data (doctor results, not placeholders).
  - If the owner opened a tunnel, browser-check the deployed UI.
- **Evidence:** the owner's output (secrets removed) and the verdict in the report.
- **Stop if:**
  - capacity is short;
  - the output differs from "Expected";
  - anything would touch `main`, or would need AWS changes or public ports.
- **Later option, the owner's call:** the repository can be pulled on the server and a developer session run there under a separate, read-only Linux user. It follows this same pipeline.

### 3.10 Acceptance
- **Do:**
  - Show the owner each criterion with its evidence, side by side with old OpsX where it replaces a feature.
  - List what is not done or not verified.
  - The owner sets **Accepted**.
- **Stop if:** any criterion lacks evidence.

### 3.11 Documentation & handoff
- **Do, in the same change as the code:**
  - `REPOSITORY_MAP.md`: new or moved files, endpoints, tables and recipes.
  - The milestone file (for example `MILESTONE_1.md`): the slice's status. Link it from `FEATURE_PARITY.md` when a capability is fully ported.
  - `OPEN_ISSUES.md`: new risks and gaps.
  - `SHIFT_HANDOFF.md`: an entry using its template.
  - The task report in `docs/rebuild/reports/`.
- **Verify:** another developer can name the next task and its files from the handoff alone.

## 4. Commands

| Command | Runs | When | Time (this host) |
|---|---|---|---|
| `scripts/check.sh` | secret scan, prettier check, build of every workspace (this is the type check: packages read each other's built types), unit tests | while coding, before every commit | ~1.5 min (measured 24 Nov) |
| `scripts/check.sh full` | quick + integration tests (throwaway PostgreSQL in Docker), `npm audit --audit-level=high` | before **Locally Verified**; CI runs it on every push | ~3.5 min (measured 24 Nov) |
| `scripts/check.sh smoke` | full + `deploy/smoke-test.sh` (throwaway stack, kills the worker mid-run) | once per milestone, before a server package | not measured yet |
| `npx vitest run <file>` | one test file | while coding | seconds |
| `node scripts/check-secrets.mjs` | secret scan only | docs-only changes | seconds |

- **Results:** each run writes `.pipeline/<UTC>-<level>.md` (summary) and `.pipeline/<UTC>/<step>.log` (gitignored).
- **CI:** `.github/workflows/ci.yml` runs the full level for `rebuild/**` branches once they are pushed.
- **Install:** `npx -y npm@10.9.2 ci`. The host's npm 9.2 crashes on workspaces.

## 5. Saving tokens and time (without skipping checks)

- **Look up before you read:**
  - map → handoff → only the files named;
  - never re-audit the repository; update the map instead;
  - never re-research what a doc already records (decisions, exploration, parity).
- **Load only what applies:** one skill per need, chosen by its description. No heavy review skills mid-coding: `/code-review` and `/security-review` run once, on the final diff.
- **Run tests in order of size:** focused → `check.sh` → `check.sh full` once before Locally Verified → smoke once per milestone.
- **Keep reports short:** one page, with links to `.pipeline/` summaries and logs, not pasted logs.
- **Run the live check once:** one live check at milestone end, not after every fix (owner's build workflow).

## 6. Handoff (both developers)

At the end of every task or shift, add a `SHIFT_HANDOFF.md` entry. Required fields:
- branch and commit;
- completed work and the files changed;
- tests run, with results (link the `.pipeline/` summary);
- browser verification;
- server verification status;
- known issues and risks;
- remaining work;
- the exact next task.

Read the latest entry and its commits before starting. Never guess what the other developer changed.

## 7. Tooling audit (24 Nov 2026) and gaps

| Check | Old OpsX (`main` `0d33fee`) | `opsx-next` before the pipeline | Pipeline now |
|---|---|---|---|
| Type checking | `tsc` in build (server, web) | `tsc` strict + `noUncheckedIndexedAccess`, per workspace | reused, through the build step (a fresh clone has no built types to check against) |
| Unit tests | vitest: server 52 files (529 tests), web 2 files (14) | vitest `unit` project | reused |
| Integration tests | — (unit tests with fakes) | vitest `integration` on throwaway PostgreSQL 17, RLS schema test | reused |
| End to end | `deploy/smoke-test.sh` | `deploy/smoke-test.sh` (throwaway stack, worker killed mid-run) | reused (smoke level) |
| Formatter | none | none | **added:** prettier 3.9.10 (`.prettierrc.json`, width 120), check on the whole code base |
| Secret scan | none | none | **added:** `scripts/check-secrets.mjs` (no dependency) |
| Dependency audit | none | none | **added:** `npm audit --audit-level=high` |
| CI | none | none | **added:** `.github/workflows/ci.yml` (runs once pushed) |
| One command and evidence | none | none | **added:** `scripts/check.sh` with `.pipeline/` summaries |
| Lint (ESLint) | none | none | **gap**, proposed below |
| Web unit tests | 2 files | none (`apps/web`) | **gap**: add a vitest `web` project with the first ported page logic |
| Automated browser tests | none | none | **gap**: manual browser stage for now; Playwright proposed |
| Shell lint, container scan | none | none | **gap**: `shellcheck` and `trivy` are not installed on the host |

**Proposed next (needs the owner's OK, because these add dependencies or tools):**
- ESLint with `typescript-eslint` and `react-hooks` rules.
- Playwright for the SOC workflow end to end. It downloads browser binaries, about 150 MB.
- Pinning the GitHub Actions by commit SHA.
