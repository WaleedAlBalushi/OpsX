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

If two skills fit, use the OpsX one first.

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
Go straight to the file below. Search the whole repo only if the map doesn't answer it, and fix the map when a file moves.

| To change… | Server (`server/src/`) | Web (`web/src/`) |
|---|---|---|
| A check's result / status rule | `assurance/checks.ts`, run by `assurance/runner.ts` | — |
| What is expected, log-type learning | `assurance/baseline.ts`, `assurance/discovery.ts` | `pages/Baseline.tsx`, `LevelEditor.tsx` |
| Splunk searches (SPL) | `connectors/splunk-reads.ts`; client `connectors/splunk.ts` | — |
| Blind spots / data path / splunkd log | `connectors/blindspots.ts`, `assurance/pipeline.ts`, `connectors/splunkd-log.ts` | `pages/SplunkLogs.tsx` |
| Grouping, causes, investigation | `assurance/situations.ts`, `correlate.ts`, `situations.controller.ts` | `pages/SituationDetail.tsx` (Investigation), `Situations.tsx` |
| Seen before / known problems | `assurance/known.ts` | `pages/Known.tsx` |
| Issues and their steps | `assurance/work.controller.ts`, `playbooks.ts` | `pages/Issues.tsx`, `IssueWhy.tsx`, `Playbooks.tsx` |
| Telemetry, scheduled searches | `assurance/views.controller.ts` | `pages/Telemetry.tsx`, `facts.ts` |
| Delivery check | `assurance/delivery.ts`, `delivery.controller.ts` | `pages/Delivery.tsx` |
| Licence / allowance | `assurance/investigate.ts`; capacity `connectors/splunk-reads.ts` | `pages/Ingestion.tsx`, `LicenceView.tsx`, `AllowanceEditor.tsx`, `Why.tsx` |
| KPIs (a Reports tab) / charts | `assurance/kpis.ts`, `kpis.controller.ts`, `charts.controller.ts` | `pages/Kpis.tsx` |
| Reports, reporting gaps | `assurance/reports.controller.ts` | `pages/Reports.tsx` |
| Change Management (requests, lifecycle, evidence, verification, recipients, email / Slack, retention) | `assurance/changes.controller.ts`, `change-lifecycle.ts`, `change-evidence.controller.ts`, `change-files.ts`, `change-verify.ts`, `change-channels.controller.ts`, `change-mail.ts` | `pages/ChangeManagement.tsx`, `ChangeForm.tsx`, `ChangeDetail.tsx`, `ChangeEvidence.tsx`, `ChangeNotify.tsx`, `ChangeDecide.tsx`, `ChangeShared.tsx` |
| Personal mailboxes (Gmail / Microsoft 365 OAuth) and Admin › Email sign-in | `account/mail-oauth.ts`, `account/mail-accounts.controller.ts` | `pages/MailAccounts.tsx` (card in `Admin.tsx` › Account) |
| Lab scenarios | `assurance/lab.ts` | `pages/Lab.tsx` |
| Estimates (ingestion, disk) | — | `forecast.ts`, `pages/LicenceView.tsx`, `Infrastructure.tsx` |
| Topology, impact, recorded components | `assurance/topology-model.ts` (rules), `topology.ts` (graph), `topology.controller.ts` | `pages/Topology.tsx`, `topology/` |
| Matrix, history, blind spots, what changed, ingestion fleet, investigation evidence | `assurance/workspaces.ts` (rules), `workspaces.controller.ts` | `pages/TelemetryViews.tsx`, `Ingestion.tsx`, `WhatChanged.tsx`, `Forwarders.tsx`, `console/EvidenceTimeline.tsx` |
| AWS Operations (4a + Account Intelligence: collectors, coverage, policy, inventory) | `aws/` (`client.ts` auth, `collectors/*` one module per service + `collectors/index.ts` registry, `discovery.ts` engine, `scheduler.ts`, `policy.ts`, `inventory.ts` accounts + status/metrics, `reads.ts`, `doctor.ts`, `aws.controller.ts`, `selftest.ts`), process `aws-collector.ts` | `pages/AwsOperations.tsx` (areas), `AwsDiscovery.tsx` (coverage, Resource Explorer), `AwsTopology.tsx` + `awsLayout.ts` (diagram; builder `aws/topology.ts`), `AwsChanges.tsx` (changes; `aws/cloudtrail.ts`), `AwsCost.tsx` (cost; `aws/billing.ts`, `aws/billing.controller.ts`), `AwsSecurity.tsx` (security; `aws/exposure.ts`, `collectors/security.ts`), `public/aws-icons/`, `aws.css`, `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md`, `docs/runbooks/aws-account-intelligence.md` |
| Workflow Studio (engine, nodes, safe SPL, runner) | `workflows/` (`engine.ts`, `graph.ts`, `registry.ts`, `targets.ts`, `spl.ts`, `nodes/*` (`nodes/loops.ts`: Select targets, For each, Collect; `nodes/data.ts`: Transform, Parse text), `expressions.ts` (references, `{{= }}` JSONata), `parse.ts` (parser worker), `workflows.controller.ts`), `workflow-runner.ts` | `pages/WorkflowStudio.tsx`, `WorkflowParts.tsx`, `docs/WORKFLOW_STUDIO_DESIGN.md`, `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` |
| Servers & access, remote commands (execution connections, servers, bindings, allowed commands, SSH / SSM) | `execution/` (`access.ts` rules, `inventory.ts`, `servers.controller.ts`, `commands.ts` allow-list, `rules.controller.ts`, `adapters.ts` SSH / SSM, `run.ts`, `http-api.ts` HTTP guards, `integrations.ts` packages, `api.ts`, `packages.controller.ts`), nodes `workflows/nodes/exec.ts`, `http.ts`, `approval.ts`, `code.ts` (sandbox `workflows/code.ts`); approvals `workflows/approvals.ts`, `approvals.controller.ts`; connection kinds `ssh`/`aws_ssm` in `setup/connections.controller.ts` | `pages/ServersAccess.tsx`, `AllowedCommands.tsx`, `ApiIntegrations.tsx`, `WorkflowActivity.tsx`, `Connections.tsx`, `docs/runbooks/remote-commands.md` |
| Source detail (one host / index / sourcetype) | `assurance/charts.controller.ts` (`telemetry/sources/...`) | `pages/SourceDetail.tsx`, `console/SourceCards.tsx` |
| Overview | `assurance/console.controller.ts`, `states.ts` | `pages/Overview.tsx`, `console/Visibility.tsx` |
| Design system: table, drawer, tabs, disclosure, hints, findings, plain meanings; dashboard cards and charts | — | `console/ds.tsx`, `console/deck.tsx`, `meaning.ts`, `console/ui.tsx`, `console/TimeChart.tsx`, end of `console/console.css` |
| Source table and detail | `charts.controller.ts` (`telemetry/source`) | `console/SourceTable.tsx` |
| Customers, coverage | `setup/catalog.controller.ts`, `assurance/service.controller.ts` | `pages/Customers.tsx`, `CustomerViews.tsx` |
| Connections, doctor | `setup/connections.controller.ts`, `doctor.ts` | `pages/Connections.tsx` |
| Login, users, audit | `auth/`, `admin/users.controller.ts`, `audit.ts` | `pages/AuthPages.tsx`, `Admin.tsx` |
| Secrets, MFA, signing | `security/` | — |
| Slack messages | `notify.ts` | — |
| Background jobs and their timing | `worker.ts` | — |
| A new API route | add the controller to `main.ts` | call it through `api.ts` |
| A new page or route | — | `main.tsx`, menu in `Shell.tsx` |
| Shared UI, colours | — | `kit.tsx`, `ui.tsx`, `styles.css` |
| Database | new file in `server/migrations/`, latest number + 1 | — |

Other: tests sit next to the code (`*.test.ts`); end-to-end `deploy/smoke-test.sh`; install and run `cli/opsxctl`, `deploy/docker-compose.yml`.
After a change: progress note in `docs/progress/`, status in `docs/ROADMAP.md`, check rules in `docs/ASSURANCE_CHECKS.md`.

## Key docs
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
