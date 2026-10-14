# OpsX Observability — Current Signals and Next Steps

**Updated 2026-10-14.** Scope: local API, worker, Docker infrastructure and BOTSv3 lab processes, not a production APM platform.

## Today: inspectable signals

| Layer | Where evidence comes from | Common failure clue |
|---|---|---|
| API | NestJS startup/routes, request HTTP errors, Docker `api` logs | 500/404, timeout, startup fail |
| DB/migrations | Docker PostgreSQL health, migration one-shot logs, SQL records | missing table/schema, connection rejected |
| Worker | Docker `worker` logs (default 60s cycles) | integration failures, missed rule/ticket sync |
| Integrations | `integration_health`, normalized observations/events | connection failure vs missing one metric |
| Internal Docker assets | `internal_asset_samples` local monitor | stale CPU/RAM, stopped/unverified container |
| SIEM lab | Splunk connector observations, `_internal` diagnostics | index-level license/diagnostic evidence missing |
| BOTSv3 simulator | tmux processes, SQLite queue, publisher logs | no enqueue/drain, paused queue, worker lock |
| Customer service | `assurance_results`, `customer_issues`, history/notes | stale evidence, disabled/missing baseline |

## Checks

```bash
cd ~/OpsX
docker compose ps -a
docker compose logs --tail=100 api
docker compose logs --tail=100 worker
curl -fsS http://localhost:3000/health
bash scripts/lab/opsx-lab.sh status
```

API health HTTP 200 does not mean the worker, Splunk connector or simulation are healthy. The application should expose separately available collection, evaluation and dependency-scope evidence.

## Status semantics

Separate freshness of the **observation** from freshness of the **evaluation** and from **integration health**. The UI may keep historical results for context while current health is Unknown. Always disclose when samples come from Docker, replayed BOTSv3 data, synthetic cloud-like signals or Splunk platform metrics.

## Improvements required

- Structured correlation IDs and per-cycle timings, connector per-capability success/failure and latency metrics.
- Alerting on stalled worker/publisher, stale observations, failed migrations, queue buildup and API error budget.
- Bounded log retention, redaction and sensitive field filtering.
- Metrics/tracing backend chosen after deployment requirements; don't add costly services by default.
- Health endpoints for liveness vs readiness and workload lag.
- Performance dashboards with API percentiles, Postgres query cost, job duration and storage growth.
- Monitor chart data cardinality, old checkpoints and stale evidence after restarts.

See `../operations/RUNBOOK.md`, `../testing/TESTING.md` and `../security/SECURITY_STATUS.md`.