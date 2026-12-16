# Validate OpsX on one lab Splunk

Proves what OpsX really does on one real Splunk in a lab. A failure is caused on purpose, and OpsX's answer is compared
with the evidence in Splunk. The lab simulator can only stop the whole feed, so Group A waits until it can stop one host
or log type. Every test in Group B needs an explicit approval first.

<!-- diagram: testing/lab-simulation -->
```mermaid
%% Purpose: the current AWS lab feed and how OpsX judges a failure test. The simulator was checked on the Aster Finance server on 16 Dec 2026; it belongs to the lab owner and is not in this repository. It has no stop for one host or log type, so a test can only stop the whole feed or change something on the Splunk side. Thick line: a person's action.
flowchart TB
  eng["Engineer"]
  data[("data/events.jsonl<br/>BOTSv3 events")]
  replay["~/opsx-lab/replay.py<br/>on the Aster Finance server<br/>2 events/s by default<br/>replays the file without end<br/>keeps host, source, sourcetype, raw<br/>stops below 8 GiB free disk<br/>no stop for one host or log type"]
  side["Splunk-side test<br/>approved first: a search,<br/>port 8089 or low disk"]
  splunk[("Aster Finance Splunk<br/>index opsx_sim_live")]
  checks["OpsX checks<br/>reporting, log types,<br/>volume"]
  issue["OpsX issue<br/>and situation"]
  run["OpsX Lab & scenarios<br/>matching issue<br/>opened in time?"]
  eng ==>|"1 · start a scenario"| run
  eng ==>|"2 · stop replay.py:<br/>the whole feed"| replay
  eng ==>|"2 · or"| side
  side ==> splunk
  data --> replay
  replay -->|"HEC, timestamp =<br/>time of sending"| splunk
  checks -->|"read-only searches,<br/>port 8089"| splunk
  checks --> issue --> run
```

<sub>Source: [lab-simulation.mmd](../diagrams/testing/lab-simulation.mmd) · [SVG](../diagrams/testing/lab-simulation.svg)</sub>
<!-- /diagram -->

## The lab simulator

Checked by the lab owner on the Aster Finance server on 16 December 2026. It belongs to the lab owner and is not in this
repository; OpsX never changes it.

| | |
|---|---|
| Script | `~/opsx-lab/replay.py` |
| Input | `data/events.jsonl` (BOTSv3 events) |
| Rate | 2 events per second by default |
| Time | Each event's timestamp is replaced with the time it is sent |
| Kept | The original host, source, sourcetype and raw event |
| Delivery | Splunk HEC into the index `opsx_sim_live` |
| End | None: the file is replayed again and again |
| Disk guard | It stops by itself when less than 8 GiB of disk is free |
| Stop one host or log type | **Not possible.** Only the whole feed can be stopped, by stopping `replay.py` |

So OpsX can test more than the simulator can cause:

| Lab & scenarios scenario | Caused how | Here |
|---|---|---|
| The whole feed stops | Stop `replay.py` (B1) | Supported |
| Ingestion goes over the allowance | Lower the approved allowance in OpsX, no data sent (B2) | Supported, OpsX side |
| OpsX loses access to the customer's Splunk | Block port 8089 (B5) | Supported, Splunk side |
| An approved scheduled search is disabled, or fails | Change the search in Splunk (B3, B4) | Supported, Splunk side |
| Splunk runs low on disk | A temporary file (B6) | Supported, Splunk side; it also stops the simulator (see B6) |
| A forwarder stops connecting | Stop a Universal Forwarder (B7) | Only with a forwarder: the simulator sends by HEC |
| One source stops, one log type stops, every security log type stops, an event-driven type stays quiet, several hosts lose the same type, a source sends much less | Stop one host or log type (Group A) | **Not supported** by the current simulator |
| A real volume burst, events with the wrong time, the scheduler skips searches | Extra or mis-timed data, or `limits.conf` (Group C) | Parked |

Read-only checks on the Aster Finance server: `pgrep -af 'opsx-lab/replay.py'` (is it running) and `df -h /` (how far
from the 8 GiB guard). In Splunk, search `index=opsx_sim_live` for what arrived.

## Rules

- Lab only. Never reset Splunk data, Docker volumes, BOTSv3 or the simulator's input file.
- No generated data is sent into Splunk. Tests that would need it are parked (see Group C).
- One test at a time. Recover fully before the next test.
- Every approved OpsX setting changed for a test is written down first and restored afterwards.
- Each test compares three things: the approved expectation, the Splunk evidence, and OpsX's conclusion.
- Splunk shows what was observed. It doesn't always prove that a source itself is healthy or unhealthy.
- A result that matches the intended behaviour is a pass, even if no alarm fires. Only a real mismatch is a bug.

## Fill in first

| Value | Yours |
|---|---|
| Customer in OpsX | |
| Splunk connection name | |
| Index under test (`<index>`; the simulator writes `opsx_sim_live`) | |
| Host for one-host tests (`<host>`) | |
| Steady security log type on that host (`<type>`) | |
| Health or other log type on that host | |
| Event-driven log type | |
| Second and third host sharing `<type>` | |

## 1. Prepare (read-only)

Changes nothing. Do it before any test.

### 1.0 Run the read-only report
On the OpsX server. The report refuses all writes and prints no tokens or passwords. It does hold customer, host and
search names, so treat the file as internal.

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec -T db psql -X -U opsx -d opsx < docs/testing/lab-report.sql > ~/lab-report.txt 2>&1
```

### 1.1 Record what this Splunk gives OpsX
In **Connections**, run the doctor and record: Splunk version, permissions, and anything marked partial or missing.

### 1.2 Record how each log type is classified
List each log type on the test host with its role and pattern, from **Telemetry · Expected log types**.

Event-driven log types raising no silence alarm is the **intended behaviour**, not a failure. The classification
itself is what gets checked: does the pattern match the real rhythm of that log type? If all
log types of the replay are event-driven, tests A2, A3 and A5 have no suitable log type: a limit of the test, not a bug.

### 1.3 Record the current state from existing history
Use the data already in OpsX and Splunk. No waiting period is needed, unless the history is too short for one specific
check. If so, write down which check and how much history it needs.

| Check | Approved expectation | Splunk evidence | OpsX conclusion | Match? |
|---|---|---|---|---|
| Hosts reporting | | Search S1 | | |
| Log types arriving | | Search S2 | | |
| Ingestion today | | Search S3 | | |
| Open issues, and is each one explained? | | | | |
| Do Home, Customers and Telemetry agree? | | | | |

### 1.4 The five monitoring states
Find a real example of each one on the platform.

| State | Where it appears | Example found? |
|---|---|---|
| Discovered, not approved | Proposals, Blind spots | |
| Approved, no result yet | Baseline, Blind spots | |
| Configured, not reporting correctly | Problems, Telemetry | |
| Can't be evaluated: Unknown, with the reason | Problems, Blind spots | |
| Reporting correctly, fresh evidence | Telemetry, Baseline | |

## Evidence searches (read-only)

```spl
S1: | tstats max(_indextime) as last where index=<index> by host | eval last=strftime(last,"%F %T")
S2: | tstats max(_indextime) as last where index=<index> by host, sourcetype | eval last=strftime(last,"%F %T")
S3: index=_internal source=*license_usage.log type=Usage idx=<index> earliest=@d | stats sum(b) as bytes
S4: index=_internal sourcetype=scheduler earliest=-1h | stats count by status
```

## For every test

1. Open **Settings › Lab & scenarios** and start the matching scenario.
2. Write down the start time. Do the action.
3. Wait up to the time limit. Record the approved expectation, the Splunk evidence and OpsX's conclusion.
4. Open the issue and situation. Save their text. Record the score below.
5. Undo the action. Finish the Lab run.
6. Confirm recovery: **3 healthy checks in a row**, history kept, nothing unrelated closed.

| Score | Pass means |
|---|---|
| Detection | Right resource and condition, within the limit |
| No needless alerts | No alarm where none is intended, no repeated messages |
| Grouping | Related alarms form one problem, unrelated ones stay apart, each keeps its evidence |
| Explanation | Confirmed, possible and unknown are kept apart, and the evidence is correct |
| No false claim | No invented cause, no claim about VPN, collector or device |
| Useful to the engineer | Shows what is affected and the next step, without opening Splunk for routine facts |

## Group A: needs a stop for one host or log type (not supported now)

The current simulator can't stop one host or log type, so these tests can't run yet. They stay here because OpsX's checks
and the Lab & scenarios page support them; they need a simulator that can do it, decided by the lab owner. Don't change
the running simulator for them.

| # | Action | Limit | OpsX must show | Must not show |
|---|---|---|---|---|
| A1 Host stops | `stop <host>` | 60 min | That host Broken, with the right last-event time | Several sources failing together, or any invented cause |
| A2 Log type stops | `stop <host> <type>` | 20 min | Partial reporting (Degraded), host still alive | A silent host |
| A3 All security types stop | Stop each security type on the host, keep the health type | 20 min | Security visibility Broken while the host reports | "Host healthy" |
| A4 Event-driven quiet | Stop the event-driven type for 30 min | 30 min | **No alarm**, which is the correct result | Degraded or Broken |
| A5 Same type on 2 or 3 hosts | Stop `<type>` on each host within minutes | 20 min | One situation, shared problem as probable only | A proven location, or separate unrelated problems |
| A6 Volume drop | Stop one high-volume type on a host with an approved volume check | 75 min | Volume below normal for that hour, naming the contributor | A full outage |

## Group B: needs a separate approval

Each test changes a setting, a search, a connection or a resource, so each one needs its own safe
procedure and explicit approval before it runs. The table only lists what the test would prove.

| # | Action | Undo | Limit | OpsX must show | Must not show |
|---|---|---|---|---|---|
| B1 Whole feed stops | Stop `replay.py` on the Aster Finance server (write down first how it was started) | Start it again the same way | 30 min | Index `opsx_sim_live` Broken, affected hosts still visible | Collector or VPN as a cause |
| B2 Allowance passed | In OpsX, lower the approved allowance under today's use. No data is sent | Restore the recorded value | 15 min | Allowance Degraded or Broken, with contributors | Licence and allowance mixed up |
| B3 Search disabled | Disable one approved search in Splunk | Enable it | 15 min | That search Broken, then verified recovery | Any claim about detection quality |
| B4 Search fails | Make one approved search read a missing lookup | Restore it | 20 min | Failure with Splunk's own error | "Success" |
| B5 Connection lost | Remove port 8089 access for OpsX in the security group | Restore the rule | 15 min | Unknown, integration failed, the failing step | Broken, or customer down |
| B6 Low disk | Create a temporary file until 5 to 6 GB is free | Delete it, then start `replay.py` again if it stopped | 20 min | Splunk health warning, disk as likely cause. On the Aster Finance server the simulator also stops below 8 GiB, so `opsx_sim_live` goes silent too: record which came first | Data loss claimed |
| B7 Forwarder stops | Stop one Universal Forwarder. The simulator sends by HEC, so first check that the lab has a forwarder at all | Start it | 25 min | That forwarder lost, others fine | All forwarders lost |

## Group C: parked

| Test | Why |
|---|---|
| Wrong timestamps | Needs events with a wrong time in the index; the simulator always stamps the time of sending. Needs a design that respects the no-generated-data rule |
| Real volume burst | Needs extra data sent. B2 covers the allowance logic without it |
| Scheduler skips searches | Changes `limits.conf`. Only with a separate design |

## Engineer walkthrough

After Groups A and B, use OpsX as the first screen of a shift and answer from OpsX alone:

1. Which hosts did not report in the last 7 days, and for how long?
2. Which customer or Splunk needs attention now?
3. What can't be verified right now, and why?
4. How many times did you need to open Splunk, and why?

## Results sheet

| Test | Start | Detected at | Expectation | Splunk evidence | OpsX conclusion | Six scores | Recovered at | Finding |
|---|---|---|---|---|---|---|---|---|
| A1 | | | | | | | | |
