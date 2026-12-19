**October 21 AI handoff:** Read [AI Handoff](docs/project/AI_HANDOFF_2026-10-21.md) and [Current State](docs/project/CURRENT_STATE.md) before coding. Use feature/opsx-production-reshape, not older main. User prefers a complete paste-ready WSL milestone rather than microsteps. FIRST NEXT TASK: connect monitored_servers/monitored_server_samples to existing managed_components/observations/baseline_items/assurance_results/customer_issues via explicit mapping, keeping WSL as unassigned LAB. Fix SSH-origin source metadata. Do not rebuild dashboards or install a VM. Phase 1 Monitoring & Assurance only; Phase 4 auth/RBAC frozen. No application code pushes without authorization.

---

# OpsX Contributor and Coding-Agent Instructions

**Read before editing anything:** `README.md`, `docs/README.md`, `docs/project/CURRENT_STATE.md`, `docs/ui/DESIGN_SYSTEM.md`, affected feature code, and relevant accepted ADRs. This file is part of the contribution contract.

## Product invariant

OpsX is a self-hosted, organization-neutral, **SOC engineering operational assurance** platform—not a new SIEM, EDR, ITSM, orchestration/remediation engine or cloud-hosted multi-tenant SaaS.

The core path is *expected baseline + actual evidence + confidence/freshness + dependency context -> explainable operational result*. Never treat no evidence as Healthy. Never conflate failed connector with host outage. Never suppress a real Critical because another part is Unknown. No LLM-based health verdict in the core.

## Architectural constraints

- Keep a React/TypeScript frontend, modular NestJS backend, separate worker, PostgreSQL system of record, and Docker Compose lab environment unless an ADR justifies change.
- New vendors should normally require **connectors + normalized mappings**, not domain-schema/provider-specific UI rewrites.
- Integration reads are read-only. API ticket ownership/notes are limited development workflows; do not add new production mutations or remote commands without security/authorization design.
- Protect data provenance and distinguish: production-like replay, synthetic scope, actual recorded lab observations, live Docker sample, and hypothetical planned integration.
- Preserve source/event timestamps *and* observation/evaluation timestamps; document each chart's unit, aggregation and window.
- Explicit baselines are the authority for which components/checks a service should have. Missing baseline coverage stays visible.
- Keep any historical sample/mock code clearly labeled. Do not quietly revive old prototype seeds as customer production data.

## Required UI rules — non-negotiable

Read **`docs/ui/DESIGN_SYSTEM.md`** in full before any React/CSS work.

- One page = one primary question. No giant multi-purpose dashboard.
- Navigation: global scope in sidebar; domain tabs within detail pages; selection inspector for specific nodes; deep pages for investigations.
- Show only summary-critical data at top. Move deep evidence into a dedicated `Evidence` tab, side inspector or `<details>`.
- Use **existing** page shell, card, status, chart and diagram conventions. Prefer extending/reusing over inventing another style namespace.
- Functional charts only: bounded, labeled, gaps for missing points, no fake values/smoothing that implies unmeasured trends. Mark rolling values and simulated measurements.
- Diagrams must describe relationship type, direction, scope and evidence limitations. No fabricated links or status.
- Use consistent spacing/type scales, desktop/mobile layouts, light/dark themes, accessible contrast, icon+label (not just color).
- Require loading, empty, error, stale and partial-data states. No console/TypeScript errors.
- Add no more than a compact handful of top-level KPIs; avoid endless vertically stacked cards, duplicate titles/topbars, raw JSON on overview.

## Change and review protocol

1. Search existing code/docs and map the new feature to **one owner page and one primary API contract**.
2. Identify what is implemented, simulated, future, or unverified; do not invent capabilities or metrics.
3. Specify expected user decision and UI layout *before* coding, including the chart/diagram reason.
4. Implement minimally; keep changes modular and no unnecessary new global dependencies.
5. Run backend build, frontend build, relevant tests, and a route-by-route manual smoke check.
6. Update API docs, relevant architecture/assurance docs, UI design rules if a pattern changed, current-state, feature matrix, progress log and evaluation tests.
7. Review `git diff`, confirm no secrets/generated lab files/data, and ask for approval before committing/pushing unless explicitly authorized.

## Current lab caveats

Splunk integration exists for the lab; older docs referring to *no Splunk connector* are historical. BOTSv3 historical records can be timestamp-replayed and split across synthetic customers Aster Finance, Cedar Logistics and Nova Retail. Collector/transport are queue models; pause/resume is a **local CLI action**, not a production VPN operation. Splunk HEC delivery is not independent indexing proof. All API write workflows currently lack end-user auth/RBAC; do not expose publicly.

## Key documents

- `docs/ui/DESIGN_SYSTEM.md` — design constitution.
- `docs/ui/FRONTEND_IMPLEMENTATION.md` — routes and components.
- `docs/architecture/ASSURANCE_CHECK_CATALOG.md` — assurance semantics.
- `docs/lab/BOTSV3_SIMULATION.md` — lab controls/scope.
- `docs/security/SECURITY_STATUS.md` — pre-pilot gates.
- `docs/project/DOC_CURRENCY_AUDIT.md` — existing historical documents and conflicts.