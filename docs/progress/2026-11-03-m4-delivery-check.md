# 2026-11-03 · M4 part 1 · Log delivery verification (Delivery check)

**Question it answers:** "Did we receive this source's logs between T1 and T2, and what proves it?" — the customer
question that took about an hour of manual searching. Agreed with the user on 2026-11-03 (all recommendations).

## What was built

| Part | Where |
|---|---|
| Rules (pure, tested): bucket size by window (1 / 5 / 15 min), gaps = empty runs at least the source's Late threshold (2 × its usual gap, ≥ 5 min) and two buckets, "no longer kept" from retention and oldest event (never counted as gaps or zero), stable JSON + SHA-256 fingerprint, the one-sentence answer | `server/src/assurance/delivery.ts`, `delivery.test.ts` |
| Read-only Splunk searches: events per bucket (`tstats`) and indexing delay of the newest ≤ 5000 events | `server/src/connectors/splunk-reads.ts` |
| API: sources a customer's Splunk reported, run a check (engineer and above, ≤ 31 days, not in the future, source must come from the list), recent checks, a stored proof with its fingerprint re-checked ("intact") | `server/src/assurance/delivery.controller.ts` |
| Every answer stored as proof (`delivery_checks`, numbered DC-0001…) and audited (`delivery.checked`) | `server/migrations/202611041000_delivery_checks.sql` |
| Page **Telemetry → Delivery check**: source picker, window in the customer's time zone, the answer, events, first/last, gaps, indexing delay, chart (gaps red, not-kept hatched), what OpsX recorded at the time, proof (server, exact searches, who and when, fingerprint) with **PDF** (print) and **CSV**; recent checks | `web/src/pages/Delivery.tsx` |

## Safety

- Read-only; nothing typed reaches a Splunk search: the source is one discovery reported for this customer's own
  Splunk, and values with quotes or backslashes are refused.
- Data older than the index keeps is reported as "cannot be verified", never as "no events".

## Verified

- Unit tests: 172 passed (new: buckets, gaps vs rhythm, short pause not a gap, silence at the end, not-kept time
  not a gap, retention, fingerprint stability, the one-sentence answer).
- Smoke test: 150 passed, 0 failed (new: sources list, only a reported source, ≤ 31 days, end after start, not in
  the future, unknown source type, recent checks, unknown proof 404, sign-in required).
- Live check on a temporary local Splunk 10 (three `pan:traffic` hosts, fw2 paused 8 min):

| Check | Result |
|---|---|
| fw2, last 15 min | "Yes: 14 events … 1 gap(s) longer than its usual rhythm (longest 7 min)" — gap 11:18 → 11:25 Bahrain, paused 11:17:08, resumed 11:25:09 |
| fw1, same window | "no gap" |
| A new index (data only from 11:15) | "Data before 11:15 is no longer kept by the index, so that part cannot be verified" — never counted as missing |
| Stored proof changed in the database | Re-check says **CHANGED since it was stored**; the original fingerprint is also in the append-only audit log |
| Page | Telemetry → Delivery check: no console errors, no overflow at 1440 px (dark, light) and 390 px; proof readable with PDF and CSV |

## Found and fixed while building

- The "what OpsX recorded" query passed an unused parameter, which PostgreSQL rejects — every check would have
  failed (code review).
- The shared report footer said "every number comes from OpsX check results"; a delivery proof now says its
  numbers come from the customer's own Splunk.
