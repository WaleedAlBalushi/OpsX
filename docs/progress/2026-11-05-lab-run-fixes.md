# 2026-11-05 · Fixes from the first lab run on the AWS lab

The user ran "One source stops sending" on the AWS lab (`FYODOR-L` stopped with the new `replay_control.py`). OpsX
detected it (Not reporting, investigation "only host FYODOR-L stopped"), but four things were wrong or misleading:

| # | Seen | Fix |
|---|---|---|
| 1 | Lab check "No noise (at most one issue)" failed: the host's own log type (`WinEventLog:Security`, sent almost only by FYODOR-L) also went silent | "No noise: only that host's own checks raise alarms" — noise is another host, another index, a whole index, or a log type outside the host's situation |
| 2 | The situation said "2 sources stopped together — a shared path before Splunk: the network, a collector or a forwarder" | One silent host with only log-type alarms of its index is that host stopping: "FYODOR-L stopped sending · 1 log type with it" |
| 3 | The investigation said "Did Splunk receive it? Yes: 0 KB" and listed it as ruled out | Under 1 KB in 15 min proves nothing either way (leftovers from before the stop) — no longer ruled out |
| 4 | A Splunk health situation for IOWait said "a problem inside Splunk 01 on the data path" | A health warning off the data path says so: "… off the data path (IOWait) — it cannot stop data arriving" |

Also on the AWS lab (owned by the user): `aster_replay.py` got a skip check and `replay_control.py`
(`stop|resume HOST [SOURCETYPE]`, `status`) so one host or one log type can be stopped while the replay runs; the
original is kept as `aster_replay.py.before-control`.

Verified with unit tests built from the lab run (5 new; server 253), web 9, smoke 166. No temporary Splunk: the
behaviour was observed on the real lab and the rules are pure.
