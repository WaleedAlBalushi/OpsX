# 2026-10-28 — Playbooks, Change Approval, Lab & Scenarios (every tab now has a page)

| Page | Primary question | Owner API |
|---|---|---|
| Playbooks | When something breaks, what does OpsX check — and what did it find? | `GET /api/playbooks`, `POST /api/issues/:id/investigate` |
| Change Approval | What is waiting for a decision, and who decided what? | `GET/POST /api/changes`, `POST /api/changes/:id/approve|reject|done` |
| Lab & Scenarios | Does OpsX catch what it should? | `GET /api/lab`, `POST /api/lab/runs`, `POST /api/lab/runs/:id/finish` |

## Playbooks (read-only, run automatically)
When an issue **opens** (or turns Broken) the runner picks a playbook (`assurance/playbooks.ts`) and stores the
result on the issue (`issues.investigation`): steps + one conclusion.
- **cannot_read** (evidence `integration_failed`): runs the Connection Doctor, names the first failing step and fix,
  and says it is a problem reaching evidence, not proof of an outage.
- **source_silent**: last event of the source; are the other host/sourcetype pairs in the index still sending
  (one source vs whole feed); is Splunk healthy → "Only host X stopped …" / "The whole feed stopped … look at the data
  path" / "Splunk itself reports problems".
- **ingestion_over**: breakdown by sourcetype/host vs yesterday; is the last full hour above the even pace.
- **splunk_unhealthy**: red/yellow features with Splunk's reasons; disk vs the 5 GB default minimum; CPU/memory.
Issues sharing one cause reuse the first investigation (one Splunk down ≠ 44 Doctor runs).

## Notifications
Slack incoming webhook (connection kind `slack`, secret = `https://hooks.slack.com/...`, only that host accepted).
Sent when an issue opens or turns Broken, and when a notified issue resolves. **Only live customers and shared
servers** — onboarding/shadow customers are never alerted. One message per cause. *Send test message* on the
connection (admin, SOC lead). Email: not built.

## Change Approval
- Expectation changes found by discovery (approved → found), approve/ignore in one queue; new proposals per customer.
- Change requests: engineer+ asks, a SOC lead/admin **other than the requester** approves or rejects (reason
  required), the doer records what was done. OpsX does not execute changes. Every step audited.
- Recent baseline decisions from the audit log.

## Lab & Scenarios
Five scenarios (one source silent, whole feed silent, ingestion over, Splunk unreachable, Splunk disk low). Start →
cause it on the lab by hand → **proof = a matching issue opened after the start within the allowed minutes**
(`assurance/lab.ts`, tested). An issue already open before the start → "Cannot prove". *Splunk unreachable* also
fails if any Broken opens during the run (integration down must never look like an outage).

## Not built (needs a security design first — AGENTS.md: no remote commands without one)
Playbook actions that change servers, and starting lab scenarios from OpsX.

## Tested
Unit 104 · smoke 67/67 (new: change request flow incl. self-approval refused, lab start/judge/finish, Slack test
refused for non-Slack). Issue upsert (new / worse / reopened) verified on PostgreSQL 17. Not yet run on the AWS lab.
