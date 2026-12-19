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
- v1 lives only in git tag `v1-prototype`; everything in the tree is v2. One branch: `main`.
- **No fake data in the product.** Fake data lives only in tests (`test/fixtures/`).
- Every page needs: empty, loading, error, stale and "not connected" states.
- Production-ready from day 1: auth + roles + audit log (no MFA for now, owner's decision: ADR-0017), encrypted secrets.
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
cli/opsxctl init | start | stop | status | logs <svc> | doctor | aws-check | activity-verify | backup
cd server && npm run build && npm test     # API + worker, unit tests
cd web && npm run build                    # web app (tsc + vite)
deploy/smoke-test.sh                       # end-to-end on a throwaway stack
```
- Layout: `server/` (NestJS API + worker, `migrations/*.sql`), `web/` (React), `cli/opsxctl`, `deploy/`, `docs/`.
- Every route is denied unless marked `@Public()`; writes need header `X-OpsX-Request: 1`; use `@Roles()` for permissions.
- A milestone is not done until its docs are written (`docs/progress/`, `docs/runbooks/`).

## Where to change things (read this before searching)
**Open [`docs/CODE_MAP.md`](docs/CODE_MAP.md) first.** §0 says which section and which one doc fit the task; §2–§4 give
URL → page → API → server file; §5 has step-by-step recipes. Search the repo only if the map doesn't answer, and update
the map in the same commit when a file is added or moved.

After a change: see CODE_MAP §5.9 (definition of done, history row, roadmap).
