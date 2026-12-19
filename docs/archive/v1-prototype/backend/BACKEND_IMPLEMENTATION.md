# OpsX Backend Implementation Guide

**October 2026, `main`.** Node.js 22, NestJS 12, TypeScript, PostgreSQL/pg, `ts-node` for local dev, Docker multi-stage image. Unit/integration tests use Vitest and Supertest where applicable.

## Runtime process split

- API entry: `backend/src/main.ts` starts HTTP Nest app; controllers registered in `backend/src/app.module.ts`.
- Worker entry: `backend/src/worker/main.ts`; separately deployed process from same backend codebase; does integration collection, evaluation and synchronization at startup and configured interval (`WORKER_INTERVAL_MS`, Docker currently 60000).
- Migration entry: `backend/src/persistence/migrations/run-migrations.ts`; Compose `migrate` job exits after successful migration.
- DB pool: `backend/src/persistence/database.ts`, configured with `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.

## Worker cycle, in real code order

```text
ConnectorRunner.run()
replayInfrastructureMetrics()
AssuranceRunner.run():
  SourceFreshnessEvaluator
  IngestionUsageEvaluator
  ComponentHealthEvaluator
  CustomerIngestionEstimateEvaluator
evaluateLabResources()
runInternalAssurance()
syncInternalIssues()
runPipelineProbes()
evaluateProcessingDiagnostics()
syncCustomerIssues()
```

A `running` boolean prevents overlapping worker cycles within the process. A cycle errors are logged; this does not replace distributed job scheduling or durable retry accounting. Queue-publisher process for simulated Collector/Transport assurance is **separate** (`scripts/lab/queue-assurance.py`).

## Connector pathway

`IntegrationRepository.findEnabled()` -> `ConnectorRegistry.create()` -> `testConnection()` -> optional `discoverResources()` -> optional `collectObservations()` -> optional `collectOperationalEvents()` -> `IntegrationHealthRepository.success/failure`. `ObservationRepository` maps canonical external identities to managed components and persists typed values/provenance. A connector failure is recorded and must not be misreported as customer-host failure.

`NormalizedObservation`: optional externalResourceType/Id, metricKey, valueType (NUMBER/TEXT/BOOLEAN/TIMESTAMP/JSON), value, unit, observedAt, providerMetadata.  `NormalizedOperationalEvent`: external identity, eventType/code, message, observedAt, metadata.  Discovery uses `NormalizedDiscoveredResource` records plus completeness metadata. Additional capabilities may be declared but are not necessarily implemented by every connector.

## Modules and endpoints

- `overview`, `assurance`: fleet-level counters/latest deterministic findings.
- `customers`, `inventory`, `topology`, `impact`: canonical scope/mapping/dependency.
- `integrations`, `integration-health`, `operational-events`, `troubleshooting`: connectors, evidence, health, runbooks.
- `customer-ingestion`, `service-delivery`, `service-evidence`, `pipeline-probes`, `service-incidents`: service operational evidence.
- `infrastructure`, `operations-visuals`: customer stage coverage and Docker sample histories.
- `siem-operations`: index/platform metrics, diagnostics and history.
- `simulation-lab`: active simulated service scopes and queue history.
- `devices`: one customer-scoped device investigation response, with numeric historical samples and linked tickets.
- `customer-issues`, `internal-infrastructure`: persistent issue records/history/notes and internal assets.

See `../api/API.md` for exact routes and response containers. Some APIs return an array, others an object with `issues`, `services`, `integrations`, `assets`, `samples`, etc.; frontend authors must respect actual contracts.

## Assurance persistence

`assurance_rules` and `service_baselines` define what should be evaluated; results are stored as `assurance_results` with status, data confidence, expected/actual snapshots, reason and timestamps. `assurance_result_observations`/`assurance_result_events` can link to evidence. The UI should never derive authoritative health solely from a color and numeric `value`.

## Issue persistence and transitions

Customer issue synchronizer reads latest relevant recent baseline-backed findings and uses scope key to avoid duplicates. Missing/UNKNOWN evidence does not auto-resolve. Issue event history records opened/changed/recovered episodes. Customer ticket action APIs support acknowledge, assign and add note with 80-character operator/assignee and 2000-character note validation, but lack production authenticated identities. Internal issue logic lives in separate module; don't commingle scopes in DB writes.

## Development commands

```bash
cd backend
npm ci
npm run build
npm test
npm run migrate  # only with configured DB environment
npm run start:api
npm run start:worker
```

Local runtime normally uses Compose to supply DB variables; avoid duplicate process on 3000 or duplicate worker scheduling. Restart/rebuild worker after changed runtime code, not only API.

## Implementation guardrails

Keep each controller thin, bounded and scope-aware. Use parameterized SQL. Prefer queries with active baseline filtering and time-bounded indexes for graphs. Distinguish historical vs live event times. Do not expose raw provider credentials or private event payloads. Implement auth/RBAC and customer access checks before production use. Extend connectors rather than hardcode vendor fields into generic assurance schema. Add tests and corresponding docs with every rule/endpoint modification.