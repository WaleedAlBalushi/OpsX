## 2026-10-21 connector evidence addendum

Splunk lab now has three synthetic customer index scopes on ONE server: opsx_aster (5 source identities), opsx_cedar (4), opsx_nova (9). Original botsv3 historical index unchanged. In addition to earlier metrics, the connector collects splunk_index_event_count_15m, splunk_index_last_event_at, splunk_index_lag_p95_seconds_15m (P95 of _indextime minus _time) and splunk_host_license_bytes_today if available. Splunk index assurance gates verdicts on fresh integration evidence.

Shared _internal diagnostic patterns are grouped/deduplicated in the failure read API; zero pattern matches is not zero Splunk errors. Host attribution may be partial and raw len(_raw) bytes are not licensed bytes. HEC acceptance is independently checked only for SAMPLED event IDs via reconcile_hec_index.py and publish_delivery_assurance.py. User-reported 60/60 IDs were searchable on October 20, not proof of all-event delivery. See docs/project/AI_HANDOFF_2026-10-21.md.

---

# Splunk Development-Lab Connector

**Implementation:** `backend/src/integrations/connectors/splunk/splunk.connector.ts` and `splunk.client.ts`. Status **implemented for the lab**, not an approved production Splunk integration. This adapter is read-only from OpsX (Splunk search/export endpoints); the independent BOTSv3 simulator uses HEC **writes** to populate the lab.

## Configuration and boundary

Connector requires valid `index` name; optional validated `source`; `baseUrl` defaults to local lab `https://opsx-splunk:8089`, with runtime username and password supplied by approved local secret/env handling. The constructor requires a password (`SPLUNK_LAB_PASSWORD` wording); TLS verification flag is configurable. **Local lab TLS exceptions are not acceptable as silent production defaults.** Never commit passwords or use production credentials in the replay simulator.

## Supported capabilities

- `TEST_CONNECTION` verifies reachable authorized Splunk search API.
- `DISCOVER_RESOURCES`: search index, aggregate `host`, event count and first/last event time and latest customer field; return normalized discovered resources with provider identities.
- `COLLECT_OBSERVATIONS`: read hosts' latest `_time` -> normalized `last_event_at`, rolling 24h `splunk_raw_size_estimate_24h`, `splunk_event_count_24h`; additional index-level license/diagnostic observations.
- `COLLECT_OPERATIONAL_EVENTS`: read `_internal` Splunkd warnings/errors and create normalized diagnostic events with stable hash-based event IDs, log levels and component context.

## Metric catalog

| Metric key | Scope | Unit/window | Meaning and limitation |
|---|---|---|---|
| `last_event_at` | Host/source | Timestamp of latest indexed source event | A fresh index event != host health; replayed data has simulated provenance |
| `splunk_raw_size_estimate_24h` | Host/index source | Approx bytes/rolling 24h | Sum of `len(_raw)`; **not** billable licensed ingestion |
| `splunk_event_count_24h` | Host/index source | Events/rolling 24h | Ingested/replayed event count in query window |
| `splunk_license_bytes_today` | **Splunk index** | Bytes/calendar day | `_internal` license usage where logs available; not per-customer |
| `splunk_internal_log_samples_15m` | SIEM platform | Events/rolling 15min | Count of diagnostic log samples |
| `splunk_internal_errors_15m` | SIEM platform | Events/rolling 15min | Unclassified observation count, not confirmed incidents |
| `splunk_internal_warnings_15m` | SIEM platform | Events/rolling 15min | Same caveat |

Metadata includes provider/index/scope/window/source and simulation where emitted. Store `observedAt`, `receivedAt`, provider provenance and simulation flag appropriately so the UI can distinguish recent recording from original historical event timestamps.

## Operational event semantics

Events classified as `SPLUNK_DIAGNOSTIC` carry external codes such as `SPLUNK_INTERNAL_ERROR` or `SPLUNK_INTERNAL_WARNING`, message, logLevel, component and source. Deterministic classification/rules determine whether an observation should be actionable or ignored noise. A high count does not prove a customer service outage.

## UI consumption

`GET /siem-operations`: latest available index/platform metrics if observed within 5 minutes; unknown otherwise. `GET /siem-operations/history`: last six hours, most recent sample in each 5-minute bucket for each metric/integration. `GET /siem-operations/diagnostics`: recent classified events. `SiemAnalytics.tsx` selects one integration, renders the logical Splunk -> Connector -> Observations -> Assurance flow and two chart panels.

**Chart caution:** a calendar-day cumulative license value sampled every five minutes is not 5-minute ingestion. Similarly 15-minute rolling diagnostic counts overlap across samples. Avoid summing the chart series or claiming discrete per-interval flow. Empty/unavailable measurements must remain unavailable, not zero.

## Security/testing

Required before production: approved Splunk permissions, TLS validation, connector error and timeout tests, resource mapping validation, per-capability health, bounded queries/limits, rate/load impact assessment, credential rotation and audit, network egress restrictions, log redaction, retention, customer attribution model, indexing verification (where authorized) and security review.

## Relationship to BOTSv3 replay

Splunk may hold original BOTSv3 dataset and newer HEC-replayed events. `scripts/lab/simulator/full_replay.py` queries original events and sends through simulated queues toward HEC. Replay writing is **not a connector's read-only operation** and must never target real customers. HEC acceptance alone is not proof of successful SIEM indexing/search.