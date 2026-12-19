## 2026-10-21 additional API routes (current branch)

| Method | Route | Purpose |
|---|---|---|
| GET | /daily-host-report/current | Current expected Splunk log-source reporting with evidence freshness; not physical host uptime |
| GET | /daily-host-report/snapshots | Date/timezone report archive |
| POST | /daily-host-report/snapshots | Save today's snapshot, idempotent; unauthenticated DEV write |
| GET | /daily-host-report/snapshots/:id | Archived snapshot |
| GET | /daily-host-report/snapshots/:id/xlsx | Excel export |
| GET | /license-attribution | Host license byte attribution, optional customer limits, partial evidence |
| GET | /license-attribution/history | Historical license attribution |
| GET | /siem-index-ingestion | 15m indexed events, index freshness, P95 indexing lag, sampled delivery proof |
| GET | /siem-operations/failures?integrationId=UUID | Categorized shared Splunk operational patterns; 0 matches != no errors |
| GET | /real-servers | Real local WSL LAB server CPU/RAM/disk/uptime readings; NOT canonical customer assurance |
| GET | /real-servers/:id/history | Six-hour real Linux host sample history |

Service-delivery/:environmentId/:serviceId also includes serviceIndexEvidence from index assurance and delivery sample data. No trusted end-user auth/RBAC; do not expose externally. Original endpoint table below is a historical October 14 snapshot. See docs/project/AI_HANDOFF_2026-10-21.md.

---

# OpsX API Reference — Current Development Routes

**Reference:** NestJS controllers under `backend/src` on `main`, 2026-10-14. **Base:** API `http://localhost:3000`; Vite frontend proxies requests `/api/...` to equivalent API paths (prefix stripped). The service currently lacks general end-user auth/RBAC; **never publish this API on untrusted networks**.

## Read endpoints

| HTTP | Route | Purpose / response shape | Scope / cautions |
|---|---|---|---|
| GET | `/health` | `{service,status}` | Process health, not full platform dependency check |
| GET | `/overview` | customer/environment/component/integration counts, assurance counts | Latest findings may include stale evaluations |
| GET | `/assurance` | array of latest `Finding` results | Status+confidence/expected/actual/evaluatedAt |
| GET | `/customers` | array of portfolio customer records/counts | Operational customer scope, not auth |
| GET | `/customers/:id` | customer with environments/services/components | UUID; returns 404 if not found |
| GET | `/inventory` | canonical inventory | Validate response against live code |
| GET | `/operational-events` | recent normalized/classified events | Includes relevant mapping/impact context |
| GET | `/integration-health` | connector health evidence | Connector down != customer down |
| GET | `/impact/:componentId` | modeled affected dependents | UUID; potential exposure, not confirmed outage |
| GET | `/topology/:environmentId/:serviceId` | nodes/edges for scoped service | Two UUIDs; model/configured dependencies |
| GET | `/troubleshooting/:findingKey` | read-only runbook steps | No command execution |
| GET | `/infrastructure/coverage` | `{services,note}` with stage coverage | Configured vs evaluated separately |
| GET | `/infrastructure/resource-metrics/:environmentId/:serviceId` | scoped `{components}` with per-metric latest values | Stale/historical => Unknown, units/mounts matter |
| GET | `/customer-ingestion` | `{services}` usage/estimate by service | Estimated bytes vs official license bytes |
| GET | `/service-delivery/:environmentId/:serviceId` | service summary, pipeline stages, risk, source coverage | Derived from active baselines and recent results |
| GET | `/service-evidence/:environmentId/:serviceId` | expected source/delivery evidence | Last event not proof host online |
| GET | `/pipeline-probes/:environmentId/:serviceId` | `{stages}` reachability status | Optional opt-in TCP check, not tunnel proof |
| GET | `/service-incidents/:environmentId/:serviceId` | `{customer,stages,tickets,history,note}` | queue assurance + related pipeline tickets |
| GET | `/device-investigation/:customerId/:deviceId` | `{device,findings,history,issues,note}` | device mapped into active customer service; one scope selected |
| GET | `/internal-infrastructure` | `{summary,assets}` of local Docker services | Running/no health check != Healthy |
| GET | `/internal-infrastructure/assurance` | latest internal assurance findings | Local platform only |
| GET | `/internal-infrastructure/issues` | internal issue list/summary | Separate from customer issues |
| GET | `/internal-infrastructure/issues/:id/history` | internal issue history array | Numeric issue ID |
| GET | `/internal-infrastructure/issues/:id/notes` | internal note list | Response details in controller |
| GET | `/operations-visuals/infrastructure-history` | `{rangeHours:6,sampling,source,samples}` | CPU/memory 5-minute buckets, local Docker |
| GET | `/siem-operations` | `{scope,note,integrations}` | Index/platform Splunk latest telemetry |
| GET | `/siem-operations/history` | `{rangeHours:6,sampling,source,samples}` | 5min sampled rolling license/diagnostic values |
| GET | `/siem-operations/diagnostics` | `{source,events,note}` | Classification != confirmed incident |
| GET | `/simulation-lab` | `{mode,dataset,rangeHours,sampledEveryMinutes,collectedAt,scopes,samples,note}` | Synthetic scopes; queue 6h sampled history |
| GET | `/customer-issues` | `{summary,issues}` | Latest sorted issues, current list bounded to 200 |
| GET | `/customer-issues/:id/history` | event array | Numeric issue ID |
| GET | `/customer-issues/:id/notes` | `{notes}` | Numeric issue ID |

Use `curl -i` against current API for every endpoint: some historical routes and fields may evolve. Do not assume "full platform healthy" from one successful GET.

## Write endpoints — development only

| HTTP | Route | Payload | Effect |
|---|---|---|---|
| PATCH | `/customer-issues/:id/acknowledge` | `{ "operator": "Engineer Name" }` | Acknowledge currently open, not already acknowledged; records transition |
| PATCH | `/customer-issues/:id/assign` | `{ "assignee": "Engineer Name" }` | Assign currently open issue; records transition |
| POST | `/customer-issues/:id/notes` | `{ "author": "Engineer", "content": "..." }` | Adds note, audit-style event |
| PATCH | `/internal-infrastructure/issues/:id/acknowledge` | See internal actions controller | Internal issue acknowledgement |
| PATCH | `/internal-infrastructure/issues/:id/assign` | See internal actions controller | Internal issue ownership |
| POST | `/internal-infrastructure/issues/:id/notes` | Author/content | Internal investigation note |

These routes are **not** evidence of production-secure authorization. Client-provided names are untrusted text, not identity assertions. Do not add service control to the browser API without authentication, policy and audit design.

## Canonical finding

Representative shape returned by `/assurance`:

```json
{
  "id": "<result-uuid>",
  "customerId": "<uuid-or-null>",
  "environmentId": "<uuid-or-null>",
  "serviceId": "<uuid-or-null>",
  "componentId": "<uuid-or-null>",
  "customer": "<name-or-null>",
  "environment": "<name-or-null>",
  "service": "<name-or-null>",
  "component": "<name-or-null>",
  "pipelineStage": "COLLECTOR",
  "checkType": "PIPELINE_MONITORING",
  "findingKey": "<assurance-rule-key>",
  "status": "WARNING",
  "confidence": "PARTIAL",
  "expected": null,
  "actual": {"simulation": true},
  "reason": "<explainable finding>",
  "troubleshooting": "/troubleshooting/<assurance-rule-key>",
  "observedAt": null,
  "evaluatedAt": "<ISO timestamp>"
}
```

**Illustration only:** replace placeholders with real IDs/results. `actual` is rule-dependent JSON; never hardcode `queueDepth` to all check types.

## Observability and error behavior

- Many component/customer scoped paths use `ParseUUIDPipe` and produce 400 on bad UUID; missing scope returns 404 where implemented.
- API data may be missing or stale even when HTTP 200; check payload semantics, timestamps and confidence.
- Query returns can be object-wrapped or arrays; TypeScript generics in `getJson<T>()` do **not** validate data at runtime. Treat the API contract as versioned.
- Avoid reproducing raw credentials or full external event payloads in frontend or logs.
- Time-window sampling is described by each response (`rangeHours`, `sampling`) and corresponding source code; future expansion needs paging/range parameters with bounds.

## Smoke check

```bash
for path in health overview assurance customers customer-issues internal-infrastructure siem-operations siem-operations/history simulation-lab operations-visuals/infrastructure-history; do
  printf '%-48s' "$path"
  curl -sS -o /dev/null -w '%{http_code}\n' "http://localhost:3000/$path"
done
```

See `../testing/TESTING.md` for deeper route and behavior verification.