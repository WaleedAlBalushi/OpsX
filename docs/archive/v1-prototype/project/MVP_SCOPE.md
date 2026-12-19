# OpsX MVP and Current Prototype Scope

**2026-10-14:** The original September mock-first MVP was completed as a development demonstration, then extended in October. The project **is not finished or production-ready**. This scope distinguishes required product core, lab proof and future capabilities.

## Product goal

Provide SOC Engineering one understandable cross-customer view of expected vs actual service delivery, source reporting, ingestion, component/platform health and operational incidents—without replacing SIEM, EDR, CMDB or an ITSM service.

## MVP functional core — implemented in code

- Canonical customer/environment/managed-service/managed-component data model, active expected baselines and dependencies.
- Normalized provider integrations and resource mappings, typed observations and events, connector health separate from component health.
- Deterministic, explainable rule checks with `HEALTHY`, `WARNING`, `CRITICAL`, `UNKNOWN`, confidence, expected/actual context and timestamps.
- Source freshness, ingestion usage/estimate, component health, resource and pipeline diagnostics through various applicable evaluators.
- Read-only troubleshooting context, configured dependency topology and potential impact.
- Customer and internal operational issues, lifecycle transitions, notes, assignment and acknowledgement (currently **lab user identity only**).
- Web frontend for portfolio -> service -> device -> incident investigation, plus internal platform, SIEM and lab workspaces.

## October lab scope — implemented for simulation

- BOTSv3 historical event replay, synthetic Aster Finance/Cedar Logistics/Nova Retail, logical Collector/Transport queues, HEC deliveries, queue assurance and recorded issue/recovery history.
- Splunk lab connector and `_internal` diagnostics/usage observation, source discovery and normalized host records.
- Simulated CPU/RAM/disk, AWS-like resource signals and local measured Docker asset status.
- Six-hour queue, infrastructure and SIEM charts; 24-hour device measurement history; interactive modeled service graph.

These are useful for product validation and demonstration **but do not prove live customer VPN, cloud, SIEM indexing or vendor universality**.

## Explicitly not in implemented/pilot-ready scope

- Trusted identity, SSO, full RBAC, per-customer authorization, audited actors.
- High-assurance production connector credentials/permissions, site-to-site tunnels, official vendor ingestion billing, verified end-to-end SIEM indexing for real customers.
- Full change request/approver persistence, policy enforcement or ITSM system replacement.
- Autonomous remediation, external command execution, opaque LLM verdicts or active industrial/network scanning.
- Hosted multi-tenant SaaS, Kubernetes/microservices/Redis solely for appearance.
- Production operational retention, backups, monitoring, vulnerability assessment and robust automated E2E test coverage.

## Acceptance goals for subsequent iterations

1. Every required baseline check reveals evidence **or explicit Unknown**, not an invented healthy state.
2. SOC engineer can navigate incident -> customer/service/device -> expected/actual -> related events/ticket/timeline with understandable provenance.
3. Injected lab failure is attributable to the correct simulated customer and stage; issue and recovery transitions are measured and repeatable.
4. UI complies with `../ui/DESIGN_SYSTEM.md` and remains uncluttered with new integrations/checks.
5. Later pilot requires approved security, real data access and deployment gates in `../security/SECURITY_STATUS.md`.

## Scope-control rule

Before adding a feature, identify the SOC engineering pain point, baseline/data evidence, owner screen, user action, evaluator/API contract and validation scenario. Avoid accidental project expansion into a general SOC SIEM, ITSM or remediation engine.