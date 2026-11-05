# 2026-11-03 · M2.1 Source reporting levels

**Why:** in the lab the user stopped the simulator and every host still showed Healthy. Each host's silence limit
was 3 × its largest gap in 24 h; for a bursty replay that is hours, so "Healthy" only meant "not past a very long
limit yet". Agreed with the user on 2026-11-02: three timing layers and three states, levels edited by engineers.

## What was built

| Part | Where |
|---|---|
| Levels Critical 10 min · High 30 min · Standard 2 h · Low 24 h · Not watched; suggestion from the log type; lowered when normal pauses would not fit; Late threshold from the typical gap | `server/src/assurance/baseline.ts` |
| Discovery reads the typical gap (95th percentile) and each host's log types, proposes a level with a plain-words note; checks approved before levels get one levelled proposal; a waiting proposal follows a new level or Late threshold | `connectors/splunk-reads.ts`, `assurance/discovery.ts` |
| Late state (Degraded) before Not reporting (Broken) | `assurance/checks.ts` |
| Silence checks every minute for Critical and High, every 5 min for the others; a result is stored when it changes or every 5 min; Not watched is not checked and its open issue closes as "not a verified recovery" | `assurance/runner.ts`, `worker.ts` |
| Edit level (any engineer, reason required, new version, open issue carried, audited) and version history | `POST /api/baseline/:id/level`, `GET /api/baseline/:id/history` |
| Late-only situations stay off Slack | `assurance/situations.ts`, `correlate.ts` |
| Telemetry → Sources: Level column with Edit level drawer and history, Reporting / Late / Not reporting, Late · limit column, approval strip at the top; Baseline tab: level and Edit level; host report: late, not reporting with limit, not watched | `web/src/pages/LevelEditor.tsx`, `Telemetry.tsx`, `Baseline.tsx`, `Reports.tsx` |
| Web proxy re-resolves the API (Docker DNS) so rebuilding only the API never leaves a 502 | `web/nginx.conf` |
| Migration: `baseline_items.sensitivity`, `late_minutes` | `server/migrations/202611031000_reporting_levels.sql` |

## After the update on the server

1. Connections → **Run discovery** on Splunk 01 (or wait for the 6-hourly run).
2. Telemetry → Sources → **Approve all**: every host, index and log type gets its level and Late threshold.
3. Change any level from the Level column (reason required).

## Verified

- Unit tests: 165 passed. Smoke test: 141 passed, 0 failed (new: level set with a reason, reason required, unknown
  and same level refused, levels only for reporting checks, history keeps who/why and the earlier version, Not
  watched stays listed, an engineer can change a level).
- Live check on a temporary local Splunk 10 with four firewall hosts (`pan:traffic`, one event every 20 s; removed
  afterwards):

| Step | Result |
|---|---|
| Discovery | Every host, the index and the log type proposed **Critical, Not reporting after 10 min**, "usually sends every 1 min → Late after 5 min"; a check approved before levels (180 min) got a levelled proposal (v3) |
| Approve all | 7 checks approved in one go |
| All 4 firewalls stopped | **+6–7 min Late** (6 alarms → one situation, no Slack) · **+12 min Not reporting** (same situation). Before: Healthy for hours |
| fw4 set to Not watched by an engineer | Its alarm closed as not verified; the situation became "5 sources stopped together"; the page lists it as Not watched |
| Firewalls back | All alarms closed after **169 s** (3 healthy 1-minute checks); the situation closed as verified |
| Pages | Telemetry (Host Reporting), Reports, customer Baseline tab: no console errors, no overflow at 1440 px (dark, light) and 390 px |

## What the live check changed

1. A waiting proposal did not pick up a new Late threshold when its limit was unchanged → proposals follow level
   and Late changes too.
2. The page showed "checked 5 min ago" and an old "last event" while checks ran every minute → between stored
   results the latest one is updated in place.
3. A situation with one source set to Not watched closed as "not verified" although the others recovered →
   verified when every issue still watched at the end recovered.
4. Rebuilding only the API left the web proxy answering 502 → the proxy re-resolves the API name (Docker DNS).
