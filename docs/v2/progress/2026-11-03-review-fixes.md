# 2026-11-03 · Review fixes (five recommendations)

An external review of M2–M4 made five recommendations; all were accepted and built on 2026-11-03.

| # | Recommendation | What changed |
|---|---|---|
| 1 | Delivery check: event time is not arrival time | The check now reports events that **happened** in the window, events Splunk **received** (indexed) in it, events of the window that **arrived after it ended**, **late periods** (indexed later than the source's Late threshold: "up to 39 min late, all in by 09:54") and **missing** periods (no data even now). Uses `tstats` with `_index_earliest/_index_latest` and `max(_indextime)` — verified on Splunk 10 before use |
| 2 | Don't lower a device's level automatically | Discovery keeps the level from the log type. When the source's normal pauses do not fit, the proposal says **"Exception needed"** and records the level its rhythm fits; **Approve all skips it**; an engineer decides **Keep level** or **Approve exception**, reason required, versioned and audited (`baseline.level_kept` / `baseline.exception_approved`) |
| 3 | Probable cause ≠ confirmed cause | Every situation shows **Probable cause (not confirmed)**, the **evidence** for it, and what is **still unknown** (what OpsX cannot see: network, collector, devices…). It is **Confirmed** only when an engineer records the cause after recovery. Slack includes "Still unknown" |
| 4 | KPIs must not count one failure three times | Blind time is counted **once per monitored source** (a host; an index only where no host check covers it), overlapping alarms merged; MTTD and visibility use the same units. After recovery a worker job (`blind-recheck`) searches Splunk again minute by minute: **lost** (no data even now), **arrived late** (indexed later than the source's rhythm) or on time (data had resumed — not blind); not yet re-checked periods count whole and are shown as such |
| 5 | Proofs must resist database tampering | Each delivery proof is **signed with Ed25519**; the key is derived (HKDF) from the master key in `deploy/.env`, never stored in the database. The page shows "signature valid"; **Download signed proof (.json)** lets a customer or auditor verify it with OpenSSL 3; `GET /api/delivery/public-key` publishes the key |

Files: `assurance/kpis.ts`, `kpis.controller.ts`, `discovery.ts`, `assurance.controller.ts`, `delivery.ts`,
`delivery.controller.ts`, `situations.ts`, `correlate.ts`, `notify.ts`, `connectors/splunk-reads.ts`,
`security/proof-signing.ts`, migration `202611061000_review_fixes.sql`; pages `Delivery.tsx`, `Telemetry.tsx`,
`SituationDetail.tsx`, `Situations.tsx`, `Kpis.tsx`.

## Verified

- Unit tests: 185 passed (new: one firewall feed = one source; index without host checks merged; lost / delayed
  split; never lower a level; two-times answer; late periods; probable cause with evidence and unknowns; signing).
- Smoke test: 159 passed, 0 failed (new: public key, exception decisions refused input and sign-in).
- Live check on a temporary local Splunk 10:

| Check | Result |
|---|---|
| #2 A firewall pausing 44 min | Proposed **Critical**, "Exception needed … approve an exception to Standard with a reason"; Approve all approved 4 checks and left 3 exceptions; no reason → refused; with a reason → Standard, audited |
| #1 Events from 09:14–09:19 indexed at 09:54, window 09:04–09:24 | Happened 6 · received in the window 0 · arrived after it 6 · late 09:14–09:20 up to 39 min, all in by 09:54 · missing 09:04–09:14 |
| #5 Signature | OpenSSL: "Signature Verified Successfully"; payload edited → fails; report **and** fingerprint changed in the database → fingerprint "intact", **signature not valid** |
| #3 fw1 + fw2 stopped together | "Probable cause: a shared path before Splunk — the network, a collector or a forwarder", evidence and three "still unknown" items |
| #4 fw1 resumed with its missed events sent late, fw2 without | After recovery the re-check found **fw1: 0 min lost, 8 min late** and **fw2: 12 min lost, 0 late**; the minutes of recovery checks (data back, on time) are not counted as blind |
| Pages | Telemetry, Delivery check, situation page, Assurance KPIs: no errors, no overflow at 1440 px (dark, light) and 390 px |

## Found while checking

- The first version counted the whole period until **verified** recovery as blind; the live check showed fw2's data
  was back 3 minutes before that. Only lost and late minutes now count as blind.

## Follow-up: sources approved before the fix

Approved reporting checks are never re-proposed, so on a server already set up nothing was waiting after the update,
and levels lowered automatically before the fix stayed lowered. Discovery now proposes such a check once more at the
device's level when it was learned, is below that level and no person decided it (no manual level, no exception
decision). Approve all raises the ones whose rhythm fits; the others wait as exceptions.

## Follow-up: one outage is not a rhythm

On the lab server the simulator had been stopped for about 16 h, and 24 sources asked for an exception to Low:
discovery took the longest silence in 24 h as the source's normal pause. A normal pause now has to repeat: the
search also returns the third-longest silence (`pause_s`) and the number of silences (`gaps`). With at least 3
silences the third-longest is the normal pause; one or two longer silences are outages and the proposal says so
("Its longest silence (960 min) happened only once or twice in 24 h: an outage, not its rhythm."). A source with
fewer than 3 silences cannot tell a rhythm from an outage: its longest silence is used and a person decides.

Checked on a temporary Splunk 10 with synthetic hosts: one 16 h stop → longest 961 min, pause 1 min (no
exception); two stops of 3 h and 2 h → pause 1 min; a batch every 40 min → pause 40 min (exception, correct);
two events 16 h apart → 1 silence (a person decides). Unit tests 189 passed.

## Follow-up: decide several exceptions at once

19 lab sources still needed a decision (BOTSv3 replay hosts that really pause 15–40 min, many times a day), each
with its own reason. Telemetry → Sources now lists the exceptions with a checkbox each ("Why" folds the learning
note): select one, several or all, write one reason, then **Keep device level** or **Approve exception**.
`POST /api/baseline/exceptions {ids, decision, reason}` (engineer+, 1–500 ids) decides them all or none in one
transaction; each source still becomes its own approved version with its own level and its own audit entry.
Smoke test: 166 passed, 0 failed (new: reason and ids required, all-or-none, two sources decided at once each with its
own level, two audit entries).
