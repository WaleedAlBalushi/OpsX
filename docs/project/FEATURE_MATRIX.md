# Feature Matrix — Implemented, Lab-only, Planned

**2026-10-14.** Source of truth: current main code and prior historical implementation docs. "Implemented" means code exists; it does not establish production readiness or exhaustive testing.

| Area | Implemented now | Evidence/data source | Boundary / next step |
|---|---|---|---|
| Customer/service inventory | GET customer portfolio and scoped detail; overview footprint | PostgreSQL canonical records, baselines | Baseline source-of-truth integration pending |
| Operations overview | Top KPI counts, prioritized fresh findings, source->processing stage breakdown | `/overview`, `/assurance`, `/customer-issues` | Recent evaluation != verified live coverage |
| Service investigation | Tabs for pipeline, React Flow dependencies, devices, monitoring, incidents, evidence | `/service-delivery`, `/topology`, `/assurance` plus subpanels | Topology modeled; no link-discovery proof |
| Device investigation | Device identity, findings, recent numeric metric charts, related tickets | `/device-investigation/:customerId/:deviceId` | Picks one service scope; chart 24h; scope is not auth |
| Infrastructure | Reference graph, asset selector, latest health, 6h CPU/RAM line charts, internal assurance | `/internal-infrastructure`, `/operations-visuals/infrastructure-history` | Local Docker lab only, not customer AWS |
| SIEM Analytics | Integration selector, connector flow, diagnostic/license charts, event filtering | `/siem-operations`, `/siem-operations/history`, `/siem-operations/diagnostics` | Index/platform scoped; rolling counts; not SIEM alerts |
| Simulation Lab | Customer selector, queue metrics, replay pipeline, backlog and HEC counter charts, ticket timeline | `/simulation-lab`, `/service-incidents/...` | Synthetic customers; simulated transport; HEC != indexing |
| Customer issue center | Filter/search, issue detail, history, acknowledge, assignment and notes | `/customer-issues` and PATCH/POST paths | No auth/RBAC; limited result set |
| Internal issue center | Infrastructure issue list, history, notes, actions | `/internal-infrastructure/issues` | No auth/RBAC; separate domain |
| Inventory | Asset inventory page | `/inventory` | Inventory completion and governance TBD |
| Change Approval | Three-step impact review wizard | React state plus read APIs | **Frontend-only prototype**; no durable approval record |
| Mock connector | Mock discovery/observations/events | Connector registry/runner | Historical demo fixtures, not real sources |
| Splunk connector | Lab connection test, discovery, observations, `_internal` metrics/events | REST export searches in connector | Read-only lab connector; approved prod config absent |
| Source assurance | Last-event freshness vs active baseline | `SOURCE_FRESHNESS` | Threshold and integration confidence critical |
| Ingestion | Usage/estimate and simulated caps | `INGESTION_USAGE`, `INGESTION_ESTIMATE` | Different units: estimated bytes vs licensed metrics |
| Pipeline assurance | Queue pause/backlog, probes and processing diagnostics | BOTSv3 queue assurance + OpsX worker | Different evidence types; no real VPN measurement |
| Resource monitoring | CPU/RAM/disk, operational state and lab-mode infra signals | `observations`, container samples, resource replay | Replayed data is simulated; health semantics freshness-aware |
| Dependencies/impact | Stored graph and potential dependent traversal | `component_dependencies`, topology/impact API | Graph completeness unknown; potential only |
| Deployment | Docker Postgres/migrate/api/worker, local Vite | `docker-compose.yml`, `opsx.sh` | Production TLS, auth, secret manager, backup missing |
| Automated testing | Existing backend suite and build scripts | Vitest + TypeScript/Vite | Add E2E/API security and simulation tests |

## Status terms

- **Implemented**: source-code path and UI/API route exist.
- **Lab validated**: prototype scenarios run in the synthetic/simulated environment, not production proof.
- **Planned**: no complete implementation or approved access yet.
- **Blocked**: dependency on SOC Engineering/organizational access/decision.
- **Production-ready**: **not assigned to the current platform**.

## Product guardrails

No data != Healthy. A connector failure != a component outage. Never silently hide Critical. Simulated VPN != physical VPN. HEC delivery != indexed event. Persisted issues != authenticated/authorized issue management.