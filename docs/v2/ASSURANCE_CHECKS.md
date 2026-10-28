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
| `ingestion_allowance` | Service | ≤ approved MiB per **UTC day** | Latest central-monitor record for the index (`used_mib`), cross-checked with the customer Splunk's own `license_usage.log` for the same UTC day up to the record time | **Healthy** < 80 % · **Degraded** ≥ 80 % · **Broken** ≥ 100 % (exact value; shown percentage is rounded down). **Unknown** when the record is older than 15 min, is for another day, the monitor reports a collection failure, or the monitor cannot be read |
| `telemetry_index` | Telemetry | New events at least every *N* min | `| tstats max(_time)` on the customer's own Splunk, last 24 h | **Healthy** ≤ N min · **Broken** > N min or no events in 24 h (evidence *empty*). **Unknown** if the search fails |
| `index_retention` | Service | Configured retention ≥ approved days | `frozenTimePeriodInSecs` from index settings | Not evaluated on a schedule yet — change detection only. Configuration is not proof of the promise or that old data exists |

### Learned values
- **Silence allowed** (`telemetry_index`): 3 × the largest gap between 1-minute buckets in the last 24 h, at least
  15 min. Proposed once; after approval it is owned by people (no automatic change proposals).
- **Allowance** (`ingestion_allowance`): the central monitor's configured `plan_mib`. The customer is matched by the
  index found on that customer's own Splunk, otherwise by exact customer name; ambiguous matches stay unmatched.

### Evidence rules
- Two measurements agree when they differ by ≤ 3 % or ≤ 0.1 MiB. If they disagree, the **higher** value decides the
  condition, so a breach is never hidden, and the explanation says so.
- If the monitor's configured plan differs from the approved value, the approved value is used and the explanation
  says so.
- Overall status: Broken > Degraded > Unknown > Healthy. A Broken item is never hidden by Unknown ones. A latest
  result older than 15 minutes counts as Unknown (checks not running).

## Not yet
Unknown → issue after a window, situations for shared components, recovery verification, search headroom
(free disk vs Splunk's minimum), forwarders, HEC, skipped searches, Splunk health report.
