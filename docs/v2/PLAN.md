# OpsX v2 — Build Plan

Goal: a production-ready rebuild, designed in the OpsX Platform canvas,
installed with `install.sh` and operated with `opsxctl`. No fake data —
the product starts empty and is connected to real systems (AWS lab first).

## Phases

| # | Phase | Delivers | Needs data? |
|---|---|---|---|
| 1 | Foundation | Login, users, roles, MFA, audit log, encrypted secrets, health endpoint, `install.sh` (DB / App / Single-node), `opsxctl start/stop/status/doctor/backup` | No |
| 2 | Setup | Customers, service packages, connections + Connection Doctor, shadow-mode onboarding, `opsxctl connector/customer/user` | No |
| 3 | First connector | Splunk (read-only), tested against recorded responses, then the AWS lab | Lab |
| 4 | Assurance | Expected vs actual, evidence quality, findings → situations → issues, Why? | Lab |
| 5 | Act | Workflow editor, Change Approval, Slack/email approvals | Lab |
| 6 | Proof | Reports, topology, server investigation, verified recovery | Lab |
| 7 | Operate | `opsxctl upgrade/rollback`, `secrets rotate`, release images | — |

**Status (2026-10-28):** 1–2 done · 3 done (Splunk connector, Connection Doctor verified on the AWS lab) ·
4 started (discovery, proposed baseline with approval and change detection, first two checks — see
`docs/v2/ASSURANCE_CHECKS.md`).

## Definition of done (every phase)
- Tests pass; builds pass; manual route check done.
- Empty / error / stale / not-connected states exist for new pages.
- Security review for anything touching auth, secrets, connectors or commands.
- Docs updated.

## Open decisions
- Repo ownership and visibility (personal public vs organization private).
- Team workflow: branches, tickets, reviews, approvers.
- Theme tokens for the brand palette (navy / teal) in `docs/ui/DESIGN_SYSTEM.md`.
