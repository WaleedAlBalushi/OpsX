## 2026-10-21 migration addendum

Additional versioned migrations present on feature/opsx-production-reshape:
- 20261022_customer_license_limits.sql: explicitly configured customer license limits; no made-up contracts.
- 20261023_customer_license_assurance.sql and 20261024_customer_scoped_issues.sql: customer-scoped licensing assurance and issue support.
- 20261025_customer_splunk_source_baselines.sql: newer active fictional customer baselines with 18 original Splunk host-field identities (5 Aster, 4 Cedar, 9 Nova).
- 20261026_daily_host_snapshots.sql: durable dated report JSONB snapshots and uniqueness per date/timezone.
- 20261027_splunk_index_ingestion.sql: per-customer index ingestion baseline/rule.
- 20261028_splunk_failure_detection.sql: high-signal operational pattern classifications.
- 20261029_delivery_assurance.sql: lab_delivery_samples for sampled HEC-to-indexed verification.
- 20261030_real_server_monitoring.sql: monitored_servers and monitored_server_samples, separate from canonical customer components/observations.

**Unfinished integration:** monitored_server samples do not yet produce canonical baseline-driven customer assurance/tickets. Explicit mapping and provenance are required; WSL is a LAB host. Consult physical migration files for exact SQL and docs/project/AI_HANDOFF_2026-10-21.md.

---

# Persistence Model and October Schema Extensions

**2026-10-14.** This document complements the original extensive `POSTGRESQL_SCHEMA.md` and physical migration files; **the SQL migrations are authoritative**. It describes the *current* domains in addition to the original canonical schema.

## Core identities

- `customers` -> `environments` -> `service_environments`/`managed_services`.
- `managed_components` with component type, pipeline stage, status, metadata.
- `component_dependencies` directed relationships (e.g., `DEPENDS_ON`), with responsibility parties and inventory relationships.
- `service_baselines` by environment/service/version/active-effective period; `baseline_items` required checks and expected component/metric/config.

## Integration and observations

- `integrations`, `integration_capabilities`, `integration_health`.
- `discovered_resources` (from `0009_discovered_resources.sql`) and `external_resource_mappings` link provider identities to managed components.
- `observations` typed `NUMBER/TEXT/BOOLEAN/TIMESTAMP/JSON`; value must match type; includes integration/component/customer/environment/service links, metric_key, unit, observed_at, received_at, provider_metadata and indexes.
- `operational_events`, `operational_event_rules` record normalized/classified evidence and mapping.

## Assurance and provenance

- `assurance_rules`: rule_key/type/version/enabled/config.
- `assurance_results`: customer/environment/service/component, rule, check_type, pipeline_stage, status, `data_confidence`, expected/actual JSON snapshots, reason, observed/evaluated time.
- `assurance_result_observations` and `assurance_result_events` link verdicts to underlying evidence.
- `troubleshooting_guides` and `troubleshooting_steps` persist safe guidance.

## Newer operational tables by migration

| Migration family | Added domain | Runtime owner |
|---|---|---|
| `20261011_internal_infrastructure.sql` | `internal_assets`, `internal_asset_samples` including CPU/memory and container status | Local Docker monitor + infrastructure pages |
| `20261012_internal_assurance.sql` | Internal health assurance | Internal assurance evaluator |
| `20261013_internal_issues.sql` | Internal issues and issue event history | Internal issue synchronization |
| `20261014_ticket_ownership.sql` | Internal ticket ownership fields | Internal ticket actions |
| `20261015_ticket_notes.sql` | Internal issue notes | Internal ticket notes |
| `20261016_splunk_diagnostics.sql` | SIEM diagnostic classification extensions | SIEM connector/diagnostics |
| `20261017_customer_packages_and_siem_rules.sql` | Customer package configuration and SIEM rules | Ingestion and processing assurance |
| `20261018_customer_ingestion_assurance.sql` | Ingestion estimation rules | Customer ingestion evaluator |
| `20261019_customer_issues.sql` | `customer_issues`, `customer_issue_events`; scope_key/episode/state/severity | Customer issue synchronization |
| `20261020_resource_replay.sql` | Resource replay assurance support | Lab resource evaluator |
| `20261021_accelerated_opsx.sql` | Customer issue ownership/notes, optional pipeline TCP targets/results and lab processing rules | Ticket actions, probes, diagnostics |

Exact table definitions, CHECK constraints and indexes belong to the migration files. No unseen table names are asserted beyond what is confirmed in migrations.

## Out-of-repository lab state

The BOTSv3 simulation queue is a local SQLite file under `~/splunk-lab/simulator/pipeline_queue.sqlite3`, *not* an authoritative PostgreSQL customer-service database. It has queue `pending`, `controls`, `counters` and delivered ID state. A Python publisher takes controlled read-only snapshots and writes normalized assurance into PostgreSQL. Replay spools/checkpoints and lab process locks are local state; avoid accidentally committing them.

## Database change protocol

- Create a new numbered/date-prefixed migration; do not silently edit applied migrations.
- Ensure re-runnability or explicitly mark one-time migration semantics.
- Add indexes for scoped/time-bounded queries; avoid unbounded scans for charts.
- Define tenancy/authorization query requirements before production exposure.
- Document sensitive payloads/retention and provenance.
- Add migration-from-empty verification and upgrade tests.