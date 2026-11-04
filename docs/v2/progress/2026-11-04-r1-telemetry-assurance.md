# 2026-11-04 · R1 Advanced Telemetry Assurance

**Question it answers:** is the host still sending all the security data it should, not only *something*?

Before R1 a firewall that kept sending `pan:system` while its traffic and threat logs had stopped was **Reporting**:
the host check takes the newest event of any log type, and the log-type check takes any host in the index. No check
watched a host + log type together.

## What was built

| Part | What it does |
|---|---|
| Check `telemetry_logtype` | One host + log type (`index/host|sourcetype`), judged with the host's other approved log types |
| States | **Healthy** arriving · **Degraded** Late (screen only) or **Partial reporting** (past its limit, the host still sends some security data) · **Broken** every approved security log type missing, even if health logs arrive, or the host sends nothing · **Unknown** Splunk not readable |
| Learning (discovery) | Once a day per connection: 14 days hourly + 24 h at 1 minute per pair, hosts with ≥ 2 log types only, `tstats` only. Patterns: steady, regular batch, event-driven (never proposed), learning (< 7 days) |
| Role | security or health, proposed from the log type name, changeable by an engineer (versioned, reason) |
| Approval | Never automatic; grouped by log type on Telemetry → Sources ("Approve these 3"); manual expectations allowed |
| Sources page | New "Expected log types" section: one row per host, one chip per log type (arriving / late / missing, health), event-driven and learning log types listed muted |
| Issues | One queue row per host; each pair keeps its own Why? page |
| Investigation | Data Pipeline playbook: other log types from the host, the same log type on other hosts (from their Late point), a new log type on the host (possible rename), parsing warnings, wrong time, forwarder, queues; re-run when Late becomes Partial reporting |
| Situations | Same log type lost on several hosts → "a shared problem is likely, where is not known yet"; one host → "why is not known yet"; also when the index-wide check of that log type joins |
| Slack | Unchanged rules: Partial reporting / Broken notify (one message per situation), Late never |
| KPIs | **Partial security visibility** per host, apart from blind time, never in a minute already counted as blind; lost vs late re-checked after recovery |
| Lab & Scenarios | 4 scenarios, written for real lab hosts |

## Verified on a temporary Splunk (deleted afterwards)

A throwaway OpsX stack and a temporary Splunk 10, with a generated test source (fw01–fw03: `pan:traffic`, `pan:url`
steady security, `pan:threat` random, `pan:system` health; 8 days of history backfilled). The test source lived only in
the scratch folder; nothing was added to the real lab, `~/splunk-lab` or the real OpsX.

- Discovery: 12 pairs → 9 steady, 3 event-driven (threat), 0 regular; event-driven never proposed.
- Lab runs, judged by OpsX's own Lab & Scenarios:

| # | Required case | Result |
|---|---|---|
| 1 | One required log type stops while the host keeps reporting | **Passed** — Late at 6 min, Degraded · Partial reporting at 11 min, investigation "limited to fw01", verified recovery 3 min after resume |
| 2 | All required security log types stop, health logs continue | **Passed** — Broken "Security visibility lost on fw01 … only pan:system still arriving"; host check stayed Healthy; one situation; verified recovery |
| 3 | An event-driven log type stays quiet | **Passed** — `pan:threat` stopped on fw01 for 30 min: no alarm, no other expected-log-type alarm (judged "held") |
| 4 | Several hosts lose the same log type | **Passed** — 3 host alarms + the index-wide `pan:url` check in one situation "pan:url missing on 3 hosts — a shared problem is likely, where is not known yet"; all three investigations say the same; verified recovery for every host |
| 5 | Recovery verified | **Passed** in 1, 2 and 4 (3 healthy checks in a row) |

- KPIs after the runs: partial security visibility 91 host-minutes on 3 hosts, full blind time 0.
- Pages (text-only check): Sources, Issues, Situations, Lab, KPIs at 390 / 768 / 1440 px, both themes — no errors,
  nothing off screen.

## Found and fixed during the live check

- The lab rule "no Broken during the run" counted unrelated alarms (Splunk IOWait, data quality) → judged on this
  feature's own checks only.
- When the index-wide check of the log type joined the situation, the old cause text ("a shared path before Splunk —
  the network, a collector or a forwarder") came back; it contradicts hosts that still send other logs → the log-type
  cause also applies then.
- The root's investigation ran while the other hosts were only Late, so it said "limited to fw01" and that showed as
  ruled out → investigation re-runs when Late becomes Partial reporting, other hosts count from their Late point, and
  the stale line is no longer shown as ruled out once several hosts are in the situation.
- "On 9 of 8 days": observed days now counted by calendar day, like the search.
- Repeated wording in the Partial reporting sentence and in the situation impact (one line per host now).
- Random sparse events could pass the first "regular batch" rule → it now needs the median gap close to the longest gap.

## Known limits

- Event IDs or categories inside one log type (Windows EventCode, PAN subtype): later.
- Event-driven log types cannot be verified by silence; that needs configuration evidence or an approved test event.
- Daily exports (gap ≈ 24 h) are not watched per pair (their limit would pass 24 h); the host check covers them.
- The 24 h / 1-minute learning search is the heaviest new read; it runs once a day per Splunk. Watch it on very large
  Splunks.
- The existing index-wide sourcetype check still judges event-driven log types by silence (its proposal asks for an
  exception, which a person decides) — worth revisiting.
- The lab simulator on the AWS lab has no "stop one log type of one host" option yet; which script runs there must be
  confirmed before it is added.

## Tests

Server 210 (20 new in `logtypes.test.ts`), web 9, both builds clean.
