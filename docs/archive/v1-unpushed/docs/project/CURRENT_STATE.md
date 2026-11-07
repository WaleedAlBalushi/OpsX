# OpsX — Current State (2026-10-21)
**Authoritative source branch: `feature/opsx-production-reshape`. Phase 1 Monitoring & Assurance. Advanced development LAB prototype, NOT production-ready.** Start with [AI handoff](AI_HANDOFF_2026-10-21.md). Prior 2026-10-14 `main` state is historical.

## Product
OpsX provides a self-hosted SOC Engineering assurance layer comparing **expected customer services/packages/required components** against **actual mapped monitoring evidence**, with explicit confidence, operational findings and issue investigation. Not a SIEM/EDR/ITSM or auto-remediation tool.

## Existing foundation
NestJS TypeScript API + independent ~60s worker; PostgreSQL migrations; React 19/Vite TypeScript UI; Docker Compose; read-only lab Splunk REST connector and mock adapter. Canonical customer/environment/service/component identities, dependencies, active versioned baselines, resource mappings, typed observations and classified events, deterministic evaluator results and persisted issue episodes/notes/assignment. Stale/missing observations produce UNKNOWN as appropriate.

## Implemented additional October features inspected in source
- Three fictional clients on **one** local Splunk server: Aster index `opsx_aster` (5 required Splunk host-field identities), Cedar `opsx_cedar` (4), Nova `opsx_nova` (9). Original BOTSv3 history is not modified; replay sends lab recent events to customer-specific indexes. Aggregate `serverless` is not a physical server.
- Current 18-source reporting screen from active lab baselines, source freshness and connector health. Dated Asia/Bahrain daily snapshots, worker after default 08:00, report archive, .xlsx export.
- Splunk index event count/15m, last indexed event, warning/critical inactivity, P95 indexing latency; link into service investigation and issue engine. Persistent sampled accepted-to-searchable ID comparison. Shared `_internal` error matching/dedup display, not customer incident proof.
- Host-scoped license attribution, optional approved customer limits, percentage assurance and history; incomplete attribution may be PARTIAL/UNKNOWN. Raw `len(_raw)` ingestion estimate is a different measurement.
- Two current infrastructure representations: BOTSv3-based simulated CPU/RAM/disk and AWS-like signals in canonical managed components/observations/assurance; plus real WSL Linux /proc host metrics stored in `monitored_servers / monitored_server_samples` and shown on `/platform` with charts. Remote SSH collector code exists but no separate successfully monitored Linux target demonstrated. OpsX Docker internal monitor remains `/platform/internal`.
- Customer portfolio, service pipeline, topology, device, Monitoring, Incident, Evidence pages; customer and internal ticket flows and history. Lab queue collector/transport simulation and developer simulation route.

## Evidence provided by user, NOT fresh release certification
On 2026-10-20 terminal verification reported **60/60 sampled HEC-accepted event IDs searchable** (20 per customer index). Aster index snapshot showed HEALTHY, 1,884 events/15 minutes, P95 indexing lag 0.1 sec, 20/20 delivery sample confirmation. High-signal Splunk failure signals UI showed 0 matches; this does not mean the platform has zero diagnostic errors. Prior successful builds/deploys were user-reported. This doc-only update has not run a fresh backend/frontend suite or browser E2E.

## Priority gaps
1. **Unified infrastructure assurance:** real host samples are NOT mapped to canonical customer-managed components, active baseline item checks, normalized observation/evaluation or automatic customer issues. API displays standalone host thresholds; fix remote/local source attribution, preserve WSL LAB scope and use existing resource/issue architecture instead of another engine/dashboard.
2. **Expected service/package coverage:** required source/service/component/licensing information is partly modeled, but not a fully trustworthy expected-vs-actual operational package roll-up from an approved source of truth.
3. **Integrated failure/recovery:** independently validate stage distinctions and risk rollups across source/index/license/collector/transport/server, including UNKNOWN and correct customer scope; maintain shared Splunk platform distinctions.
4. **Prototype quality:** full lab E2E tests, clean database migrations, scripts external to Compose, browser routes, export, smoke/performance, documentation freshness. API has NO trusted user auth/RBAC; do not expose publicly.

## Work direction
[A unified four-milestone roadmap](ROADMAP.md): A Infrastructure Assurance (FIRST), B Package expected-vs-actual, C integrated SOC workflow, D regression/demo. **Phase 4 auth/RBAC/security hardening FROZEN pending explicit user request.** Avoid mandatory new VMs; reuse existing WSL host and labeled simulation. Do not push code without user approval.
