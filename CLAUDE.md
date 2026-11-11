# OpsX — Claude Code Guide

@AGENTS.md

> Read this first, every session. Short on purpose — details live in skills.

## What OpsX is
SOC Engineering Operational Assurance Platform.
Question we answer: **"For every customer and every managed service, are we
delivering what we promised — and what evidence proves it?"**

## Core rules (never break)
- No data ≠ Healthy. Missing evidence is Unknown, never green.
- Integration down ≠ customer down.
- Condition (Healthy/Degraded/Broken/Unknown) and evidence quality are separate.
- A cause is always a hypothesis until confirmed.
- Acknowledged ≠ recovered. Recovery needs fresh evidence.
- No AI decides health. AI may draft, never decide.

## v2 build rules
- Built from scratch. Take from v1 only what is listed in `docs/REUSE.md`.
- **No fake data in the product.** Fake data lives only in tests (`test/fixtures/`).
- Every page needs: empty, loading, error, stale and "not connected" states.
- Production-ready from day 1: auth + roles + MFA + audit log, encrypted secrets.
- Reading is read-only. Commands/scripts on production need an Approval step.
- Web UI and `opsxctl` CLI use the same API — never write to the DB directly.

## How I work with you
- Simple, short answers. Details only when asked. State confidence (HIGH / MEDIUM / LOW).
- Point to files as `path:line`.
- Never commit, push or open a PR unless you say so.
- Never reset Splunk data, Docker volumes, BOTSv3 or lab queues.
- Ask before deleting or overwriting anything.
- Team workflow: [TBD — branches, tickets, reviews, who approves merges]

## Skills — use at the right moment only

| Skill | Use when | Don't use when |
|---|---|---|
| `ponytail` | Writing or fixing code — smallest change | Plans, design talk |
| `ponytail-review` / `code-review` | Before a merge or PR | Mid-way through coding |
| `ponytail-audit` | End of each milestone | Every day |
| `anti-hallucination` + `docs` | Using NestJS, React, Splunk REST, AWS SDK APIs | OpsX business logic |
| `security-audit` / `security-review` | Auth, secrets, connectors, workflow commands, installer | Text/style changes |
| `core-protocols` | Something errors or fails | Normal building |
| `code-patterns` | New endpoint, test, Dockerfile, CI | Pattern already in repo |
| `brainstorm` | Big decisions only (architecture, auth, new area) | Small tasks — it's costly |
| `research-protocol` | Comparing tools/standards, report sources | Coding |
| `uv-workflow` | Python lab scripts | TypeScript |
| `impeccable` (`critique`, `distill`, `clarify`, `layout`, `polish`) | Redesigning or polishing a page: hierarchy, noise, wording (Operate mode: app UI) | Backend. Its launcher binary and hooks are not installed — never run them |
| `design-taste-frontend` | App screens: the rules in `references/app-screens.md` | Its marketing-page run, image search and screenshot loop |
| `emil-design-eng` | Component polish: states, focus, hover, small details | Big layout decisions |
| `break-ui` | A page is built: try worst-case data (long names, zero, huge counts) | Before the page exists |
| `review-animations` / `remove-animations` | Any motion change; motion only where it explains a change | Static pages |
| `dataviz` / `artifact-design` | Charts, reports, canvas | Backend |
| `commit-message` | Only when the user says "commit" | Never on its own |

### OpsX skills (`.claude/skills/`)
| Skill | Use when |
|---|---|
| `opsx-connector` | Adding/changing a connector (Splunk, AWS, Sentinel…) |
| `opsx-assurance-check` | Adding a check or changing how status is decided |
| `opsx-ui-page` | Building or changing any page |
| `opsx-migration` | Any database change |
| `opsx-install-cli` | `install.sh` or `opsxctl` work |
| `opsx-release` | Versioning, images, upgrade/rollback |

If two skills fit, use the OpsX one first. Each recipe in `docs/CODE_MAP.md` §5 names the skill for that step.

## Commands
```bash
cli/opsxctl init | start | stop | status | logs <svc> | doctor | aws-check | backup
cd server && npm run build && npm test     # API + worker, unit tests
cd web && npm run build                    # web app (tsc + vite)
deploy/smoke-test.sh                       # end-to-end on a throwaway stack
```
- Layout: `server/` (NestJS API + worker, `migrations/*.sql`), `web/` (React), `cli/opsxctl`, `deploy/`, `docs/`.
- Every route is denied unless marked `@Public()`; writes need header `X-OpsX-Request: 1`; use `@Roles()` for permissions.
- A milestone is not done until its docs are written (`docs/progress/`, `docs/runbooks/`).

## Where to change things (read this before searching)
**Full map: [`docs/CODE_MAP.md`](docs/CODE_MAP.md)**: URL → page → API → server file, every feature with its
tests / migrations / docs, and step-by-step recipes (new AWS collector, check, API route, page, migration, connection
kind, workflow node, background job). Open it first; search the repo only if it doesn't answer, and update it in the
same commit when a file is added or moved (its §7 command lists unmapped files).

Quick index (server `server/src/`, web `web/src/`):

| Area | Server | Web |
|---|---|---|
| Checks and status | `assurance/checks.ts`, `runner.ts`, `states.ts` | — |
| Baselines | `assurance/baseline.ts`, `discovery.ts` | `pages/Baselines.tsx` |
| Splunk reads | `connectors/splunk-reads.ts`, `splunk.ts` | — |
| Issues, investigations | `assurance/work.controller.ts`, `situations.ts` | `pages/Issues.tsx`, `SituationDetail.tsx` |
| Telemetry, ingestion | `assurance/views.controller.ts`, `workspaces.ts` | `pages/Telemetry.tsx`, `Ingestion.tsx` |
| Change Management | `assurance/changes.controller.ts`, `change-*.ts` | `pages/Change*.tsx` |
| AWS Operations | `aws/` (registry `collectors/index.ts`, engine `discovery.ts`) | `pages/Aws*.tsx`, `awsLayout.ts` |
| Workflow Studio, commands | `workflows/`, `execution/` | `pages/WorkflowStudio.tsx`, `ServersAccess.tsx` |
| Connections, auth, admin | `setup/connections.controller.ts`, `auth/`, `admin/` | `pages/Connections.tsx`, `Admin.tsx` |
| Routes, menu, API, UI kit | `main.ts` (controllers) | `main.tsx`, `Shell.tsx`, `api.ts`, `console/ds.tsx`, `console/deck.tsx` |
| Database | `server/migrations/` (latest number + 1) | — |
| Jobs | `worker.ts`; AWS in `aws/scheduler.ts` | — |

After a change: progress note in `docs/progress/`, status in `docs/ROADMAP.md`, `docs/CODE_MAP.md` if files moved.

## Key docs
- `docs/CODE_MAP.md` — **where every file lives and the exact files for common changes**
- `AGENTS.md` — shared rules for all AI tools
- `docs/PLAN.md` — build plan and phases
- `docs/REUSE.md` — what we keep from v1
- `docs/ROADMAP.md` — **vision, goals and live status; update it with every milestone, idea or decision**
- `docs/UI_GUIDE.md` — **v2 UI guide: how pages are built (read before any web change)**
- `docs/DESIGN_PRINCIPLES.md` — UX principles behind the UI guide
- `docs/UX_REVIEW.md` — usability review: principles, measurements, task results
- `docs/INFORMATION_ARCHITECTURE.md` — the primary home of every capability; check it before adding or moving a feature
- `docs/ASSURANCE_CHECKS.md` — what each check means and how status is decided
- `docs/FRONTEND_REBUILD.md` — frontend requirements, batch status and open limits
- `docs/FUTURE_ARCHITECTURE.md` — agreed future architecture
- `docs/AWS_OPERATIONS_DESIGN.md` — AWS Operations design; Stage 4a built and validated on the Stockholm lab
- `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` — AWS Account Intelligence (approved 2026-11-10): collectors, coverage, topology, cost, security; A1–A3, B1–B2 built
- `docs/WORKFLOW_STUDIO_DESIGN.md` — Workflow Studio architecture (ADR-0009); Phase 1 built
- `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` — universal actions, connections, multi-target (U1–U7); U1 built
- `docs/ai-handoff/HANDOFF.md` — **full handoff: repo, platform, status, rules, skills, test kit**
- `docs/runbooks/` — how to run OpsX and set up Splunk
- `docs/decisions/` — architecture decisions (ADRs)
- v1 is not in the tree any more: it is in git tag `v1-prototype`
