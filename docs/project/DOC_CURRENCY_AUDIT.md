## October 21 follow-up audit

The authoritative current-state bundle is AI_HANDOFF_2026-10-21.md, CURRENT_STATE.md, FEATURE_MATRIX.md, ROADMAP.md. Old October 14 main descriptions below are historical. Newly implemented: three Splunk customer indexes and 18 expected source identities; daily host snapshots/XLSX; license host attribution; 15-minute per-index events and P95 lag; sampled HEC-to-searchable IDs; categorized shared operational errors; WSL Linux host inventory at /platform with Docker internal monitoring at /platform/internal. Real host tables remain disconnected from canonical customer baseline assurance and issues. User reported 60/60 sampled indexed event IDs, but no new builds, runtime checks or E2E tests were executed for documentation.

---

# Documentation Currency Audit

**Audited 2026-10-14 against `main`.** The documents under `docs/` were initially written during the September mock MVP. They were not wrong for that milestone, but some **present-tense statements became outdated** after October simulation, SIEM and UI updates.

## Updated in this documentation pack

`README.md`, `AGENTS.md`, `docs/README.md`, `docs/project/CURRENT_STATE.md`, `docs/project/ROADMAP.md`, `docs/ui/UI.md`, `docs/api/API.md`, `docs/architecture/ARCHITECTURE.md`, `docs/integrations/README.md`, `docs/deployment/DEPLOYMENT.md`, `docs/testing/TESTING.md`, plus new detailed topical docs and an ADR. Full list in package manifest.

## Kept as historical/foundation or due for later re-review

| Existing file/family | Interpretation | Required follow-up |
|---|---|---|
| `docs/progress/2026-09-*` | Historical completed milestone snapshots | Preserve unchanged; do not use as current status |
| `docs/architecture/FOUNDATION_MODEL.md`, `DATA_MODEL.md`, `POSTGRESQL_SCHEMA.md` | Baseline domain / schema design foundation | Check against October migrations before treating as exhaustive current schema |
| `docs/architecture/ASSURANCE_MODEL.md` | Original assurance model | New check catalog supplements later specialized evaluators and simulation publisher |
| `docs/architecture/DATA_FLOW.md` | Generic normalized data flow | New current architecture/diagram docs add Splunk/BOTSv3 pipelines |
| `docs/architecture/diagrams/OPSX_OVERVIEW.md` | Original high-level drawing | New current diagrams document newer flows |
| `docs/project/PRODUCT_VISION.md`, `MVP_SCOPE.md`, `OPEN_QUESTIONS.md`, `PDR/PDR.md` | Product foundation and early decisions | Reconcile specific status labels during later product planning |
| `docs/project/CHANGE_APPROVAL.md` | Proposed UI flow | **Frontend prototype**, not persisted/approved ITSM integration |
| `docs/observability/OBSERVABILITY.md` | Original observability plan | Extend for per-capability connector and simulation telemetry |
| `docs/decisions/ADR-0001..0007` | Prior architecture rationale | Preserve; ADR-0008 adds UI discipline |
| `docs/security/SECURITY.md` | Earlier MVP security description | New `SECURITY_STATUS.md` gives current risk controls and remaining blockers |

## Known obsolete examples (avoid repeating as live facts)

- An isolated synthetic `SERVER-04` / `SERVER-STALE` / `SERVER-NODATA`, `VPN-01`, `SIEM-01`, `18/20 GB/day` mock snapshot was illustrative, **not today's full lab or live monitoring inventory**.
- Statements that "Splunk connector is not yet implemented" are outdated: there is a lab Splunk adapter on current main. **Production connector access and hardening are still pending.**
- Statements that the frontend only offers the September overview, one service view and approval wizard omit the new routed workspaces and charts.
- Statements that all data is mock/synthetic omit measured Docker and Splunk lab evidence. Conversely, recent simulated timestamps still do not establish production data.
- Do not claim original 30-test count remains comprehensive without rerunning current tests and inspecting coverage.

## Future maintenance rule

After each merge, update `CURRENT_STATE`, `FEATURE_MATRIX`, the relevant API/data/UX document, testing status and a dated changelog. Keep old history intact rather than silently rewriting it as if new functionality existed at the earlier time. Avoid conflicting present-tense documentation.