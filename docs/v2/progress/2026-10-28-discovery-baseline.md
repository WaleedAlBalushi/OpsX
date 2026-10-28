# Discovery → proposed baseline → first checks (2026-10-28)

**Goal:** connect a Splunk and let OpsX find what is there, propose what should be expected, and — after a person
approves — check it continuously. Learn → approve → watch for changes.

## What was built
| Area | Delivered |
|---|---|
| Database | `202610281000_discovery_baselines.sql`: `discovery_runs`, `discovered_facts` (source + source time + observed time), `baseline_items` (provenance, versions, approval), `assurance_results` |
| Splunk reads | `server/src/connectors/splunk-reads.ts`: index activity and rhythm, index settings, central-monitor records, native licence usage, latest event. Index names validated before use in searches |
| Discovery | `server/src/assurance/discovery.ts`: facts → proposals; customer matching by index, then by exact name |
| Rules | `baseline.ts` (proposal / change detection), `checks.ts` (allowance, data keeps arriving, overall) — pure functions |
| Runner + worker | `runner.ts`; worker jobs `assurance-checks` (5 min), `discovery` (6 h), `results-retention` (30 days) |
| API | `POST /connections/:id/discover`, `GET /customers/:id/baseline`, `POST /baseline/:id/approve|ignore`, `POST /customers/:id/baseline` (manual, source required) — approvals by SOC Lead / Admin, all audited |
| UI | Customer › **Baseline** tab (To review · Approved with live result · Add manually); *Run discovery* on Splunk connections with the step results; Home shows real assurance status, tally and the new onboarding steps |

## Decisions
- Baselines belong to the **customer** (the number is Aster's), not to the service package.
- A configured value (Server 02 `customers.json`, Splunk index settings) is a **candidate**, never proof of the promise.
- Server 02 is treated as an API-based ingestion monitor, not a License Manager. OpsX reads its records; it does not
  build another collector.
- The customer Splunk's own licence log is used as a **second measurement**, not a collector. Disagreement → the
  higher value decides, and the result says the sources disagree.

## How it was tested
- Unit tests: 76 passed (new: recorded Server 02 record parsing, proposal/change rules, allowance and silence checks
  at every threshold, stale/failed/never-observed evidence, injection-safe index names).
  A boundary bug was caught by the tests: 79.95 % was rounded to 80 % before comparing → now compares the exact
  value and shows the percentage rounded down (matches the monitor's own `88.08`).
- End to end on a throwaway PostgreSQL with all migrations and two fake Splunk servers (one serving the recorded
  Server 02 record): discovery → 3 proposals (allowance 20 MiB, retention 90 days, silence 15 min) → approval →
  allowance **Degraded 88.08 %, confirmed by the second measurement**, data **Healthy** → monitor plan changed to
  25 → change proposal v2 while 20 stays in use → changed back → proposal withdrawn → record 40 min old →
  **Unknown · stale**.
- `deploy/smoke-test.sh`: 43/43 (9 new: discovery refused for non-Splunk, empty baseline, manual entry needs a
  source, index-name validation, approve twice refused, engineer cannot approve, overview counts).

## Not yet done
- First run against the AWS lab (searches verified only against fakes built from the recorded record).
- UI not yet checked visually in a browser (built and type-checked only).
- Retention is change-detection only; search headroom, forwarders, HEC, skipped searches, Splunk health — next.
