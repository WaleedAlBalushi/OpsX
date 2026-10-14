# OpsX — Current State (2026-10-14)

**Reference branch:** merged `main`, `6bdbea8bfc3f2ddbb3e7e8dc878741a5e23a0e12`. **Phase:** feature-rich SOC Engineering lab prototype under active development, **not** production-ready. The earlier 2026-09-30 MVP current-state document was superseded by the October branch merges.

## Product and user

OpsX answers whether a managed SOC service meets its expected baseline, how reliable the evidence is, where operational degradation is likely, and what configured customers/services/devices depend on it. Primary user: SOC Engineer; secondary audiences: SOC management and academic reviewers. First reference context: Beyon Cyber. Core implementation stays organization-neutral and provider-neutral.

## Implemented system

1. **Core domain:** customers -> environments -> services -> components, managed baselines/required checks, integration mappings, typed observations, normalized events, relationships and potential-impact traversal.
2. **Runtime:** modular NestJS backend, PostgreSQL 17 migrations, Docker API + worker + migration job + Postgres, plus React/Vite frontend. The OpsX worker handles connectors, resource replay, deterministic assurance, internal infrastructure checks, probes, diagnostics and ticket transitions.
3. **Connectors:** provider-neutral contract/registry/runner, mock connector and **Splunk lab connector** for discovery, observation collection and operational diagnostics. Connector failures are tracked separately from component health.
4. **Customer assurance:** source freshness, ingestion/package estimates, component operational state, simulated resource CPU/RAM/disk and AWS-like signals, pipeline queue/processing diagnostics. Thresholds and freshness depend on particular rules and measurement context.
5. **Issues:** customer and internal issue persistence, opening/escalation/recovery transitions, history, acknowledge/assignment, engineer notes. History records are audit-style *application records*, not proof of production access control.
6. **Simulation:** historical BOTSv3 events converted to recent simulated arrivals, split across Aster Finance/Cedar Logistics/Nova Retail, routed through simulated Collector and TRANSPORT queues, then sent to Splunk HEC. Separate queue assurance process publishes observations; 6h history endpoint supports charts.
7. **UI (routed):** global collapsible/mobile sidebar, Overview, Customers, Service Investigation (pipeline / topology / devices / monitoring / incidents / evidence), Device Investigation (overview / metrics / issues / evidence), Customer Tickets and detail, Assets, Internal Platform and Tickets, SIEM Analytics, Simulation Lab. React Flow for interactive service and architecture diagrams; Recharts for numeric history; Lucide icons.
8. **Visual data endpoints:** internal Docker CPU/memory six-hour history, Splunk numeric diagnostic/license six-hour history, BOTSv3 queue depth/delivered counters six-hour history, device 24h history. Samples are collected data, not fictional chart points.
9. **Change Approval:** separate frontend-only workflow prototype; no trusted approver identity, persisted approval domain or authorization.
10. **Existing foundation:** product vision, PDR, foundation model, baseline data model, ADRs 0001–0007, architecture and original test suite. Older seed/mock demo objects still live in repository and must be explicitly distinguished from current simulation evidence.

## Evidence boundaries — especially important

- `HEALTHY` / `WARNING` / `CRITICAL` / `UNKNOWN` are assurance outcomes, not self-proving service availability.
- Status and `data_confidence` are separate; stale, uncollected, or unavailable evidence may only justify `UNKNOWN` in live-style summaries.
- Reported Splunk index license usage is **not customer-specific usage** and may be unavailable. Estimated raw-event bytes using `len(_raw)` are **not official licensed bytes**.
- Splunk `_internal` warnings/errors are **observed diagnostic counts/events**, not confirmed incidents or automatic root cause.
- Recent simulated BOTSv3 events do **not** transform historical sources into real live endpoints. Collector and VPN/transport stages are simulation queues. Delivery to HEC does **not** verify indexing.
- Docker monitor measures local lab containers, not automatically the customer's own AWS servers.
- React Flow service edges show **modeled `DEPENDS_ON`** relationships; internal platform graph is explicitly a reference dependency diagram, not discovered network links.
- A device can appear in multiple service baselines; current device investigation selects one active service scope, not all service memberships.
- The UI has more features than full automated regression coverage; frontend/backend build success alone is insufficient for a production-ready claim.

## Recent verified milestone

In WSL during October development, user reported both `npm run build` commands succeeding and Docker API health returning HTTP 200. The frontend build emitted a >500 kB minified JavaScript warning (~922 kB) but completed. The latest feature branch was merged into GitHub `main` through PR #1; documentation reflects code inspection, **not an independently executed full end-to-end suite**.

## Known gaps / risks

- No authenticated user/SSO/RBAC or access boundaries for user-facing ticket POST/PATCH actions. Do **not** expose to an untrusted network.
- Read-only is a principle for **monitoring integrations**, not a claim that all OpsX APIs are GET-only.
- Deployment TLS/reverse proxy, secrets management, scoped audit identity, CSRF/session design, backup/retention, monitoring, recovery drills and production connector permissions need work.
- Frontend still contains legacy components, duplicated CSS conventions, stale prose/text labels and a few unresolved UX correctness risks. `docs/ui/DESIGN_SYSTEM.md` becomes the enforcement standard for the next refactor.
- Frontend bundle is large and not yet code-split; additional routes/charts may raise performance cost.
- The historical simulation environment lives outside repository in `~/splunk-lab`; reproducible provisioning and lab security need improvement.
- Not all endpoints enforce customer/user access authorization; never treat customer IDs in URL parameters as a security boundary.
- UI/testing deficiencies: chart empty/stale/gap handling, route navigation, actual API response contracts and lab incident timing must be verified in a browser.

## Next decisions

1. Validate with SOC Engineering: expected source of service/package baselines, accepted monitoring providers, mapping ownership, default thresholds and source of truth, scope of ticketing and approvals.
2. Add auth/RBAC/access-scoped queries **before any production-like external access**.
3. Establish frontend design tokens/shared components and incremental responsive/E2E tests without wholesale rewrite.
4. Harden Splunk reads, error catalog, per-capability integration health, indexing verification and realistic test fixtures.
5. Define baseline coverage and operational assurance acceptance criteria, performance evaluation, retention, data minimization, backup and deployment plan.

See `FEATURE_MATRIX.md`, `ROADMAP.md`, `DOC_CURRENCY_AUDIT.md` and `../ui/DESIGN_SYSTEM.md`.