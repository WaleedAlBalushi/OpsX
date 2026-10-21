# OpsX Feature Matrix — 2026-10-21
**Implementation reference:** `feature/opsx-production-reshape`. "Implemented" means code exists, not production acceptance. "User-verified" means results in conversation, not a fresh CI result.

| Feature | State | Important boundary / next work |
|---|---|---|
| Customer / services / components / required baselines | IMPLEMENTED | Approved production baseline source-of-truth and full package comparison pending |
| Three Splunk customer indexes & BOTSv3 stream | IMPLEMENTED, user-observed | Fictional customers, single Splunk lab, historical data replay |
| Source freshness expected inventory | IMPLEMENTED | 5 Aster + 4 Cedar + 9 Nova original source identities; NOT_REPORTING != host down |
| Daily host reporting | IMPLEMENTED | Dated Asia/Bahrain snapshots, history, ExcelJS export; runtime regression needed |
| Customer license attribution & limits | IMPLEMENTED | Coverage can be PARTIAL; no invented license caps; raw size estimate distinct |
| Index ingestion assurance | IMPLEMENTED | 15-minute count, last event, 20-minute inactivity threshold, P95 lag, issue sync |
| Sampled HEC->indexed confirmation | IMPLEMENTED, user-verified 60/60 sample | Sample up to 20 per customer index, not zero-loss proof |
| Shared Splunk operational failures | IMPLEMENTED | High-signal pattern matching/dedup read-side; 0 matches != no errors |
| Service pipeline/monitoring/impact | IMPLEMENTED | Mixed modeled, simulated and observed stage semantics need careful integration |
| Customer issue lifecycle | IMPLEMENTED | Automatic scoped issues/recovery for configured checks; no auth identity |
| Simulated customer infrastructure | IMPLEMENTED | Existing resource replay in canonical `observations`/assurance, not real hosts |
| Real Linux WSL resource monitor | IMPLEMENTED | Standalone `monitored_servers` / samples, endpoint and UI; no customer baseline/issues connection |
| Remote Linux SSH collector | PREPARED CODE, NOT REMOTE-VERIFIED | No second VM registered; publishing labels currently incorrectly mark remote as LOCAL |
| Internal Docker infra monitoring | IMPLEMENTED | Separate `/platform/internal`, not customer servers |
| Lab collector/transport queue assurance | IMPLEMENTED | Simulated queues, not physical VPN availability |
| Full expected vs actual customer package | PARTIAL | Existing baselines/licensing; no complete current obligation rollup |
| Unified real host→customer assurance→tickets | **MISSING INTEGRATION** | **First next milestone**, reuse existing canonical engine |
| Full E2E fault/recovery and regression | PARTIAL | Repeatable tests, freshness, migrations, UI/export verification pending |
| Auth/RBAC/production protection | NOT IMPLEMENTED / PHASE 4 FROZEN | Don't expose prototype publicly |

**User-reported evidence:** 2026-10-20, 20/20 sampled accepted event IDs searchable per index (60/60 total); Aster 1,884 events /15m, P95 0.1 s, sampled verification 20/20. These values are not permanent platform KPIs.

See [handoff](AI_HANDOFF_2026-10-21.md), [current state](CURRENT_STATE.md) and [roadmap](ROADMAP.md).
