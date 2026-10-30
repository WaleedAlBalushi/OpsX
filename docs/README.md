**CURRENT DOCUMENTATION — October 21, 2026:** Begin with [AI Handoff](project/AI_HANDOFF_2026-10-21.md), [Current State](project/CURRENT_STATE.md), [Roadmap](project/ROADMAP.md), and [Feature Matrix](project/FEATURE_MATRIX.md). These supersede October 14 main-branch implementation descriptions below. Current branch feature/opsx-production-reshape; Phase 1 only. Next priority: unify real Linux sample data with existing customer baseline/assurance/tickets, not a third engine or dashboard.

---

# OpsX Documentation — Current Index

**Documentation snapshot:** 2026-10-14 · **Repository reference:** `main`, merge `6bdbea8bfc3f2ddbb3e7e8dc878741a5e23a0e12` · **Classification:** Development/lab, not production-ready.

This is the starting point for anyone continuing OpsX. The repo is authoritative; validate documentation against the current code after future changes. Current-state docs supersede older September prototype examples where they conflict, but the historical documents remain valuable records of design evolution.

## Start here

| Reader | Read first | Next |
|---|---|---|
| New developer or AI coding assistant | `../README.md`, `../AGENTS.md`, `project/CURRENT_STATE.md` | `architecture/ARCHITECTURE.md`, `ui/DESIGN_SYSTEM.md` |
| SOC engineer / stakeholder | `project/FEATURE_MATRIX.md`, `testing/DEMO_AND_EVALUATION.md` | `lab/BOTSV3_SIMULATION.md` |
| Frontend developer | **`v2/UI_GUIDE.md`**, `ui/DESIGN_SYSTEM.md` | `ui/UI.md`, `ui/FRONTEND_IMPLEMENTATION.md` |
| Backend developer | `backend/BACKEND_IMPLEMENTATION.md` | `api/API.md`, `architecture/ASSURANCE_CHECK_CATALOG.md` |
| Operator | `deployment/DEPLOYMENT.md` | `operations/RUNBOOK.md` |
| Connector author | `integrations/README.md` | `integrations/SPLUNK_CONNECTOR.md`, `security/SECURITY_STATUS.md` |
| Tester | `testing/TESTING.md` | `testing/DEMO_AND_EVALUATION.md` |

## Active weekly execution plans

- [Planning index](plans/README.md) — weekly execution priorities and standing scope decisions.
- [19–25 October 2026 plan](plans/2026-10-19-weekly-plan.md) — Splunk on-prem focus and the daily non-reporting-host sheet.

## Document map

### Product and status
- `project/CURRENT_STATE.md` — accurate current architecture, functionality, limitations.
- `project/FEATURE_MATRIX.md` — implemented vs lab-only vs planned features by area.
- `project/ROADMAP.md` — prioritized development direction and exit criteria.
- `project/CHANGELOG_2026-10.md` — October evolution and merge summary.
- `project/DOC_CURRENCY_AUDIT.md` — historical documents and known places to reconcile.
- Existing: `project/PRODUCT_VISION.md`, `MVP_SCOPE.md`, `OPEN_QUESTIONS.md`, `../pdr/PDR.md`.

### Architecture and implementation
- `architecture/ARCHITECTURE.md` — current system composition and boundaries.
- `architecture/ASSURANCE_CHECK_CATALOG.md` — assurance semantics and evaluator map.
- `architecture/SCHEMA_EXTENSIONS.md` — latest persistence entities / migrations.
- `architecture/diagrams/OPSX_CURRENT_ARCHITECTURE.md` — reference diagrams and limits.
- `backend/BACKEND_IMPLEMENTATION.md` — runtime modules and job order.
- Existing: `architecture/DATA_MODEL.md`, `DATA_FLOW.md`, `POSTGRESQL_SCHEMA.md`, `FOUNDATION_MODEL.md`, `ASSURANCE_MODEL.md`.

### Interfaces, integrations and lab
- `api/API.md` — actual HTTP route inventory, models and cautions.
- `integrations/README.md` — canonical connector rules, real vs planned providers.
- `integrations/SPLUNK_CONNECTOR.md` — collected observations, provenance, SIEM limitations.
- `lab/BOTSV3_SIMULATION.md` — replay, queues, assurance and recovery.
- **`ui/DESIGN_SYSTEM.md` — mandatory non-noisy UX rules for all future changes.**
- `ui/UI.md` — current routed screen map, workflows and diagram/chart placement.
- `ui/FRONTEND_IMPLEMENTATION.md` — React, state, routing and reuse notes.

### Delivery, reliability and decisions
- `deployment/DEPLOYMENT.md` — local Docker/Vite operation and verified commands.
- `operations/RUNBOOK.md` — healthy/failed/stale investigation.
- `testing/TESTING.md` — build, smoke, simulation and regression checks.
- `testing/DEMO_AND_EVALUATION.md` — repeatable stakeholder demonstration and metrics.
- `security/SECURITY_STATUS.md` — known exposure and pre-pilot gates.
- `decisions/ADR-0008-investigation-first-ui.md` — design discipline decision.
- Existing ADR-0001 through ADR-0007 remain valid unless explicitly superseded.

## Current-state rules

1. This is **SOC engineering service assurance**, not a SIEM replacement.
2. Never infer health from missing/stale telemetry; `UNKNOWN` is distinct from `HEALTHY`.
3. Mark **BOTSv3 replay, simulated transport/VPN, synthetic customers, and lab-only connectivity** clearly.
4. A Splunk HEC acknowledgement is not independently verified indexing.
5. Keep integration availability separate from customer and component availability.
6. Do not claim production deployment, SSO/RBAC, persistence of Change Approval, or universal vendor support.
7. Before designing new frontend UI, **read `v2/UI_GUIDE.md`** (v2 build rules) and `ui/DESIGN_SYSTEM.md`, then update it if a reusable pattern is accepted.
8. Changes to API, schema, workflow, chart semantics, or permissions require matching doc updates and tests.

## Update protocol

For each future feature: document the scope -> implement -> verify builds/tests -> update API/architecture where applicable -> update `FEATURE_MATRIX.md` and `CURRENT_STATE.md` -> update screenshots/diagrams where applicable -> log the milestone -> request review before merge. Documentation status is not a substitute for runtime validation.