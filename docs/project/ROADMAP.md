# OpsX Roadmap — Next Iterations

**Updated 2026-10-14.** This roadmap is **technical guidance**, not a promise of completed features or an academic submission schedule. Earlier September milestones were superseded by October lab and UI work.

## Completed-to-prototype milestones

1. Canonical data model, PostgreSQL migrations, NestJS API/worker, provider-neutral connectors, deterministic assurance, event classification, dependencies and troubleshooting.
2. Mock foundation, first customer/service/infrastructure dashboard and initial change-approval demonstration.
3. Splunk BOTSv3 lab: replay, multiple synthetic customers, simulated Collector/Transport queues, customer queue assurance, processing and resource evidence, ticket transitions.
4. Internal Docker asset monitoring and operational ticketing with history/actions/notes.
5. New workspace: global sidebar and portfolio -> service -> device drill-down; interactive topology; dedicated customer ticket center; infrastructure command center; SIEM analytics; Simulation Lab; numeric historical charts.
6. Feature branch merged to `main` via PR #1 (2026-10-14). **Not a production release.**

## Priority P0 — Stabilize and validate prototype

- Run all routes against lab data, capture screenshots and fix broken/unreachable links, old page duplication, inconsistent CSS, loading/error/freshness bugs and chart behavior.
- Validate frontend build and backend build/tests; collect per-route API smoke responses.
- Document reproducible BOTSv3 lab provisioning, credentials handling, replay stop/restart/state, retention and safe failure simulation.
- Add at least one repeatable end-to-end workflow test: baseline -> failure -> `CRITICAL`/`WARNING` -> issue -> recovery -> issue resolution and evidence history.
- Establish chart/diagram semantics (source, freshness, time axis, units, modeled-vs-observed). Introduce shared UI primitives incrementally.

## Priority P1 — SOC Engineering product validation

- Confirm baseline ownership and authoritative customer/service/package inventory.
- Confirm operational signal sources (Splunk/Sentinel, collector, transport/VPN, platform health, AWS, M365/Azure as appropriate).
- Define severity, thresholds, freshness SLAs, ticketing integration and who investigates which class of issue.
- Review whether Change Approval belongs to OpsX or an ITSM integration. Do not persist/execute changes before approvals.
- Agree on first read-only production connector and data minimization policy.

## Priority P2 — Security and reliability prerequisites

- Authentication/SSO, RBAC and **customer-scoped authorization** for all read and write endpoints.
- Audit actor identity, anti-forgery/session design, request validation and rate limiting.
- Proper secrets/TLS/cert validation, network exposure restrictions and secure provisioning.
- Database backups/restore tests, retention, storage growth controls, health/alerting, time sync, connector retries and per-capability health.
- Container/dependency scans, CI build/tests, migration tests from blank DB, smoke tests and performance budgets.

## Priority P3 — Functional coverage and scaling

- Per-service ingestion allocation and verified indexing where provider permits, alert classification and known-noise catalog.
- Further connectors via canonical model (e.g., approved Sentinel/AWS/platform monitors) without vendor-specific UI redesign.
- Scale API pagination, bounded history querying, configurable periods/time zones, data downsampling and cache policy.
- Formal evaluation of false alarms, delay, coverage and recovery accuracy across simulation scenarios.
- Enhanced workflow integrations only after SOC Engineer approval and ownership confirmation.

## UI acceptance gate for every increment

New work must pass the design checklist in `../ui/DESIGN_SYSTEM.md` and update current-state docs, API/architecture if changed, and an evaluation scenario. New charts/diagrams are not automatically valuable; they must answer an investigation question. Prevent noise by keeping details behind tabs or contextual selection and limiting summary content.

## Exit criteria (pilot, not today)

Documented agreed scope, real approved data sources, auth/RBAC, security review, verified production-style deployment, monitoring/backup/recovery, non-synthetic acceptance data, completed tests and SOC Engineering sign-off. Until then label OpsX **prototype/lab**.