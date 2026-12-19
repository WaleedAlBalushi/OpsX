# OpsX — Contributor and Coding-Agent Instructions

Applies to every human and AI contributor. **Start with [`docs/CODE_MAP.md`](docs/CODE_MAP.md)**: it says which
files and which single doc belong to your task. Read only those, plus the code you change. Don't read the whole
repo or every doc.

> Earlier generations are kept in archive tags (`docs/HISTORY.md`), and all of their files, documents and code, are
> also on `main` as byte-for-byte copies in `docs/archive/`: never edit them, never build or run them, and when
> something leaves the tree, copy it there first. Every other document describes the current product. Generated ones say so at the top and are never
> edited by hand.

## Product invariant

OpsX is a self-hosted, organization-neutral **SOC engineering operational
assurance** platform — not a SIEM, EDR, ITSM or general automation engine.

Core path: *approved expectations + actual evidence + freshness/confidence +
dependency context → explainable result → investigation → verified recovery.*

- Never treat no evidence as Healthy.
- Never treat a failed integration as a customer outage.
- Never suppress a real Broken because another part is Unknown.
- Keep condition and evidence quality as two separate answers.
- Causes are hypotheses until a human confirms them.
- No LLM-based health verdict in the core.

## Architecture

- React + TypeScript frontend, modular NestJS API, separate worker,
  PostgreSQL system of record, Docker images per service. Change only via ADR.
- New vendors = a **connector + normalized mapping**, never vendor-specific
  domain schema or UI rewrites.
- One API for everything: the web UI, `opsxctl` and integrations call the same
  endpoints with the same validation, permissions and audit logging.
- Keep source/event timestamps *and* observation/evaluation timestamps.
- Approved baselines decide what a service should have. Missing coverage stays visible.

## Data rules

- **No fake or seeded data in the product database.** Ever.
- Test data lives only in test fixtures (recorded real responses where possible).
- A fresh install shows honest empty states, not demo content.
- Label provenance: real customer, lab, shadow mode.

## Security rules

- Every user action needs an authenticated user, a role check and an audit entry.
- Roles: Viewer, Engineer, SOC Lead (approver), Admin. Nobody approves their own request. One exception: an admin's
  recorded Admin Override of their own operation in permitted non-production environments, never for critical risk
  (ADR-0013). Workflow approvals and change requests keep strict separation.
- Secrets: encrypted at rest, never logged, never returned by the API, never in git.
- Connectors read with least-privilege, read-only credentials.
- Commands/scripts on production targets run only after an Approval step,
  with output logged. Code nodes run sandboxed (no network, no files, time limit).
- Approval links in email never approve by themselves — they open OpsX, where the approver signs in.
- Outbound HTTP from workflows uses an allow-list.

## UI rules — non-negotiable

- One page = one primary question. Status first; "Why?" leads to the detail.
- Every page has empty, loading, error, stale and "not connected" states.
- Light and dark themes via design tokens; status always uses icon/label + colour.
- Charts: bounded, labelled, gaps for missing data, no invented values.
- Diagrams show relationship type, direction and evidence limits. No fabricated links.
- Accessible: real buttons/links/labels, keyboard reachable, 4.5:1 text contrast.

## Change protocol

1. Map the change to one owner page and one API contract.
2. Say what is implemented, planned or unverified — never invent capabilities.
3. Smallest change that solves it. Add tests with the change.
4. Run backend build, frontend build, tests and a manual route check.
5. Update docs that the change makes wrong; run the generators and `node docs/tools/check.mjs` (`docs/tools/README.md`).
6. Review the diff for secrets, generated files and lab data.
7. Ask before committing or pushing unless explicitly authorized.

## Lab

The lab runs on AWS (provider-owned servers) with Splunk instances holding
BOTSv3 slices acting as separate on-prem SIEMs. Access via IAM roles + SSM,
not stored SSH keys. Never expose Splunk ports publicly. Never reset Splunk
data, Docker volumes, the BOTSv3 dataset or lab queues/checkpoints.
