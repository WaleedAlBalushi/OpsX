# OpsX v2 — Assurance check catalog

Every check compares an **approved** baseline item (expected) with **fresh evidence** (actual) and stores a result:
`condition` (healthy · degraded · broken · unknown), `evidence` (fresh · stale · empty · integration_failed ·
not_configured · never_observed), expected, actual, a one-sentence explanation, source time and evaluation time.
Logic: `server/src/assurance/checks.ts` (pure functions, table tests in `checks.test.ts`). Runner: worker job
`assurance-checks`, every 5 minutes. Results are kept 30 days. Paused customers are not checked.

## How expectations are made
1. **Discovery** (`server/src/assurance/discovery.ts`, worker every 6 h or *Run discovery*) stores facts per connection.
2. Facts become **proposals** on the customer's *Baseline* tab, with their source. A discovered value is a candidate,
   not proof of what the customer was promised.
3. A SOC Lead or Admin **approves** or **ignores**. Values that cannot be discovered are entered manually with a
   required source note (stored as approved, provenance `manual`).
4. **Change detection:** if a later discovery finds a different value, OpsX adds a *changed* proposal (next version).
   The approved value stays in use until someone decides. If the value returns to the approved one, the change
   proposal is withdrawn. An ignored value is not proposed again unless it changes.

## Checks
| Kind | Area | Expected | Evidence | Result |
|---|---|---|---|---|
| `ingestion_allowance` | Service | ≤ approved MiB per **customer day** (midnight in the customer's time zone, e.g. Asia/Bahrain) | Customer Splunk's own `license_usage.log` (`type=Usage`, sum of `b` for the index) from local midnight to now | **Healthy** < 80 % · **Degraded** ≥ 80 % · **Broken** ≥ 100 % (exact value; shown percentage is rounded down). **Unknown** when the log has no entry yet today, is more than 15 min behind, or cannot be read |
| `telemetry_index` | Telemetry | New events in the index at least every *N* min | `| tstats max(_time) … by host sourcetype` on the customer's own Splunk, last 24 h — **one search per index per run**, shared by all silence checks | **Healthy** ≤ N min · **Broken** > N min or no events in 24 h (evidence *empty*). **Unknown** if the search fails |
| `telemetry_host` | Telemetry | New events from this host at least every *N* min | Same search, filtered to the host | Same rules |
| `telemetry_sourcetype` | Telemetry | New events of this sourcetype at least every *N* min | Same search, filtered to the sourcetype | Same rules |
| `telemetry_volume` | Telemetry | Last full hour ≥ *N* % (default 50) of the normal for that hour | `| tstats count where index=… by _time span=1h`, 8 days, whole hours only — **one search per index per hour** (cached across runs). Normal = median of the same hour on up to 7 previous days that had data | **Healthy** ≥ N % · **Degraded** < N % · **Broken** < N/2 %. **Unknown** (*never observed*) until 3 previous days have data; a normal below 30 events/h is not judged (Healthy, says so) |
| `telemetry_quality` | Telemetry | Indexed within *N* min of the event time, timestamps correct, events parsed cleanly | Events indexed in the last 60 min (`_index_earliest=-60m`, `_time` −7 d…+1 d, newest 5000): 95th percentile of `_indextime − _time`, events > 5 min in the future, > 1 day old; Splunk's parsing warnings (DateParserVerbose, LineBreakingProcessor, AggregatorMiningProcessor) for the index's log types, one search per Splunk per run | **Degraded** when p95 > N, ≥ 5 % future or > 1 day old, or ≥ 10 parsing warnings and ≥ 1 % of the events · **Broken** only when p95 > 4 × N (mis-timed or badly parsed data is there, so it is not called an outage). **Unknown** (*empty*) when nothing was indexed in 60 min |
| `telemetry_forwarder` | Telemetry | The forwarder holds a connection at least every *N* min (default 15) | `metrics.log group=tcpin_connections`, read by the 5-min Splunk health job | **Healthy** ≤ N min · **Broken** > N min or not seen in 24 h. **Unknown** when the metrics are older than 15 min or cannot be read |
| `index_retention` | Service | Configured retention ≥ approved days | `frozenTimePeriodInSecs` from index settings | Not evaluated on a schedule yet — change detection only. Configuration is not proof of the promise or that old data exists |
| Splunk health report | Per connection | Every feature green | `GET /services/server/health/splunkd/details` (needs `list_health`), every 5 min, for every tested Splunk connection — customer-owned or shared | **Broken** if any feature is red · **Degraded** if any is yellow · **Healthy** if all green. **Unknown** if the report cannot be read or is empty. Covers what Splunk itself watches: disk space, skipped/delayed searches, buckets, ingestion latency, forwarding. Splunk's own thresholds decide — nothing is learned, so no approval |

### Learned values
- **Silence allowed** (`telemetry_index`, `telemetry_host`, `telemetry_sourcetype`): 3 × the largest gap between
  1-minute buckets in the last 24 h, between 15 min and 24 h. Seen in one minute only → 24 h. Proposed once; after
  approval it is owned by people (no automatic change proposals).
- **Allowance** (`ingestion_allowance`): the central monitor's configured `plan_mib`. The customer is matched by the
  index found on that customer's own Splunk, otherwise by exact customer name; ambiguous matches stay unmatched.
  The monitor's own daily usage (UTC day) is no longer used for the check: the customer's day is local.

- **Volume within normal** (`telemetry_volume`): proposed only when an index has data on at least 3 of the last
  7 days and about 100 events per hour or more. Threshold 50 % of normal (Broken below 25 %).
- **Data quality** (`telemetry_quality`): allowed delay = 3 × the 95th percentile measured over a 24 h sample,
  between 5 and 60 min.
- **Forwarder connected** (`telemetry_forwarder`): every forwarder seen in 24 h on a customer's own Splunk, 15 min.

### Evidence rules
- Overall status: Broken > Degraded > Unknown > Healthy. A Broken item is never hidden by Unknown ones. A latest
  result older than 15 minutes counts as Unknown (checks not running).
- A connection failure is Unknown for every check on it, never Broken.

## Why? (investigation)
When the allowance is **Degraded or Broken**, the same check investigates (`assurance/investigate.ts`, pure, tested):
two read-only searches of the customer Splunk's licence log give today's usage **by sourcetype and host**, the
**same window yesterday** (local midnight → check time, minus 24 h) and **MiB per hour** today. The result names the
largest source and the biggest increase, e.g. *"Same time yesterday: 8 MiB, today 20 MiB (+150%). Largest:
sourcetype osquery:results (60%) … Biggest increase: osquery:results 3 → 12 MiB."* The one-line summary is added
to the explanation; the tables and the hourly chart (with the even-pace line for the allowance) are under **Why?**
on the Issues page and the Baseline tab. If the investigation itself fails, the check result stays and says so.

## Issues
Every check result keeps one **issue** current (`issues` table, `GET /api/issues`, page *Issues*):
- opened on the first Broken, Degraded or Unknown result; updated while it stays that way; closed on Healthy;
- closed when its item is no longer approved or the customer is paused;
- issues with the same customer, condition and explanation are shown as one row ("48 checks"), so one unreachable
  Splunk is one line, not 48;
- an empty list is only called "all clear" when checks ran in the last 15 minutes.

## Playbooks and notifications
New or worsening issues are investigated automatically by a read-only playbook and, for live customers and shared
servers, sent to Slack once per cause. See `docs/v2/progress/2026-10-28-playbooks-changes-lab.md`.

## Not yet
Situations for shared components, recovery verification, forwarders (lab sends without forwarders), HEC input
health (not in Splunk's health report), retention evaluation, infrastructure (CPU/RAM/disk via AWS).
