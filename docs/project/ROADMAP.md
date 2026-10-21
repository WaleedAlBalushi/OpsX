# OpsX — Implementation Roadmap (2026-10-21)
**Reference: `feature/opsx-production-reshape` | Active phase: 1 Monitoring & Assurance only | Phase 4 frozen.**

## Direction
Stop adding isolated dashboards/metrics. **Reuse the extensive implemented system to make one complete, trustworthy SOC Engineering workflow.** The user wants large coordinated implementations, not dozens of disconnected minor steps. User runs copy-paste WSL commands; AI reviews branch before work. No new VM prerequisite or unapproved real customer access.

## Milestone A — Unified Customer Infrastructure Assurance (FIRST, P0)
Existing replayed resource flow: `managed_components -> baseline_items -> observations -> assurance_results -> customer_issues`. Separately implemented real Linux flow: `monitored_servers -> monitored_server_samples -> /real-servers -> /platform`. **Bridge, don't rebuild.**

Deliverable: explicit verified monitored-server ↔ canonical managed-component ↔ customer/environment/service mapping; proper real local vs remote SSH vs BOTSv3 simulation provenance; use existing typed observations and freshness; active baseline CPU/RAM/disk/availability expectations with explainable thresholds; UNKNOWN for no reliable recent evidence, never false server DOWN; assurance results/evidence links and existing issue open/recovery; reuse Service Monitoring and per-asset history. Keep WSL as unassigned LAB unless deliberately modeled. Fix the incorrect SSH source marker inherited from local Linux publisher.
**Acceptance:** one modeled host has traceable baseline→real/simulated metric→verdict→issue→recovery history with correct customer ownership. Valid high load and missing/expired/recovered collection scenarios, plus negative no-customer-assignment case.

## Milestone B — Expected vs Actual Customer Packages (P0)
Compare managed service package/baseline expectations with actual log source counts/health, index ingestion/license usage, configured active components, infrastructure metrics and collector/transport only when independent evidence exists. Existing `baseline_items` and customer licensing check already exist. **No fake commercial limits or claims of real VPN/collector availability.**
**Acceptance:** every required package dimension is supported by evidence or clearly UNKNOWN/NOT_MODELED with time, expectation origin and affected service.

## Milestone C — Unified SOC Incident Workflow (P0)
Connect Overview → Customer → Service → evidence (sources, SIEM index, sampled delivery, licensing, infrastructure) → issue → recovery, across Aster/Cedar/Nova. Fix any misleading stage rollups without turning unmeasured stages green. Keep shared Splunk platform events distinct from customer-specific index issues.
**Acceptance:** repeatable scoped failure, warning/critical, ticket creation, recovery and no cross-customer contamination; preserve UNKNOWN semantics.

## Milestone D — Stabilization & Demonstration (P1)
Full backend test/build and frontend build; relevant route/API smoke and responsive UI; baseline/migration from clean DB; daily host XLSX; live replay and Python collector runbooks; deterministic fault scenarios with recorded detection/recovery delay; remove proven dead duplicate UI only after import graph review; update docs and honest limitations.
**Acceptance:** reproducible concise SOC Engineering demonstration with evidence and explicit gaps.

## Deferred, not silently authorized
Authentication/SSO/RBAC and Phase 4 hardening, production exposure, unauthorized integrations or remote commands, true customer network/VPN instrumentation, autonomous remediation, ITSM replacement, additional SIEM vendors without provider requirements. These are pilot dependencies only, not current work.

## Execution protocol
Inspect latest feature branch and user WSL status before edits; identify existing files to reuse and required changes; deliver each milestone as **one coherent migration + backend + UI + tests + deploy block**, with safe guards and one meaningful end-to-end verification. Do not push code until user explicitly requests.
