# Validate OpsX on the one connected Splunk

Purpose: prove what OpsX really does on real lab data before any architecture decision. This procedure changes no
application code. Nothing on AWS is touched until the owner approves that test.

## Rules

- Lab only. Never reset Splunk data, Docker volumes, BOTSv3 or the replay checkpoints.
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
| Index under test (`<index>`) | |
| Host for one-host tests (`<host>`, last time `FYODOR-L`) | |
| Steady security log type on that host (`<type>`) | |
| Health or other log type on that host | |
| Event-driven log type | |
| Second and third host sharing `<type>` | |

## Phase 1: read-only preparation

Changes nothing. Do it before any test.

### 1.0 Run the read-only report
On the OpsX server, this writes one text file and leaves the running code as it is. The report refuses all writes
and prints no tokens or passwords.

```bash
cd ~/OpsX && git fetch origin rebuild/v2
```

```bash
git show origin/rebuild/v2:docs/runbooks/phase1-report.sql | sg docker -c "docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec -T db psql -X -U opsx -d opsx" > ~/phase1-report.txt 2>&1
```

Send Claude `~/phase1-report.txt`. Check it first: it holds customer, host and search names from the lab.

### 1.1 Record what this Splunk gives OpsX
In **Connections**, run the doctor and record: Splunk version, permissions, and anything marked partial or missing.

### 1.2 Record how each log type is classified
List each log type on the test host with its role and pattern, from **Telemetry · Expected log types**.

Event-driven log types raising no silence alarm is the **intended behaviour**, not a failure. The classification
itself is what gets checked: does the pattern match the real rhythm of that log type? On earlier replay data all 52
log types were event-driven. If that still holds, tests A2, A3 and A5 have no suitable log type, and that is recorded
as a test limit, not as a bug.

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

### 1.4 Monitoring states: what OpsX supports today
Code review, 2026-11-06. It still has to be confirmed on the real platform.

| State | In the code today | Where it appears | Real example found? |
|---|---|---|---|
| Discovered, not approved | Yes: proposed baseline item | Telemetry waiting list, Baseline tab | |
| Approved, no working check | Partly: "Not checked" or "Waiting for the first check", with no issue and no single list | Baseline, customer profile | |
| Configured, not reporting correctly | Yes: Degraded or Broken, opens an issue | Issues, Telemetry | |
| Cannot be evaluated | Yes: Unknown, with the evidence state (stale, empty, integration failed, never observed) | Issues, Coverage, Baseline | |
| Reporting correctly, fresh evidence | Yes: Healthy under 15 min old | Telemetry, Baseline | |

**Known gap:** OpsX has no single view that shows all five states per source. A source expected but never discovered
exists only if an engineer adds it by hand. That path is untested.

## Evidence searches (read-only)

```spl
S1: | tstats max(_indextime) as last where index=<index> by host | eval last=strftime(last,"%F %T")
S2: | tstats max(_indextime) as last where index=<index> by host, sourcetype | eval last=strftime(last,"%F %T")
S3: index=_internal source=*license_usage.log type=Usage idx=<index> earliest=@d | stats sum(b) as bytes
S4: index=_internal sourcetype=scheduler earliest=-1h | stats count by status
```

## For every test

1. Open **Lab & Scenarios** and start the matching scenario.
2. Write down the start time. Do the action.
3. Wait up to the time limit. Record the approved expectation, the Splunk evidence and OpsX's conclusion.
4. Open the issue and situation. Save their text. Record the score below.
5. Undo the action. Finish the Lab run.
6. Confirm recovery: **3 healthy checks in a row**, history kept, nothing unrelated closed.

| Score | Pass means |
|---|---|
| Detection | Right resource and condition, within the limit |
| No needless alerts | No alarm where none is intended, no repeated Slack messages |
| Grouping | Related alarms form one problem, unrelated ones stay apart, each keeps its evidence |
| Explanation | Confirmed, possible and unknown are kept apart, and the evidence is correct |
| No false claim | No invented cause, no claim about VPN, collector or device |
| Useful to the engineer | Shows what is affected and the next step, without opening Splunk for routine facts |

Replay commands run on the lab server, from `~/opsx-lab`:

```bash
python3 replay_control.py status
python3 replay_control.py stop <host> [<sourcetype>]
python3 replay_control.py resume <host> [<sourcetype>]
```

## Group A: replay control only

Needs approval to run, but changes only the replay's stop list.

| # | Action | Limit | OpsX must show | Must not show |
|---|---|---|---|---|
| A1 Host stops | `stop <host>` | 60 min | That host Broken, with the right last-event time | Several sources failing together, or any invented cause |
| A2 Log type stops | `stop <host> <type>` | 20 min | Partial reporting (Degraded), host still alive | A silent host |
| A3 All security types stop | Stop each security type on the host, keep the health type | 20 min | Security visibility Broken while the host reports | "Host healthy" |
| A4 Event-driven quiet | Stop the event-driven type for 30 min | 30 min | **No alarm**, which is the correct result | Degraded or Broken |
| A5 Same type on 2 or 3 hosts | Stop `<type>` on each host within minutes | 20 min | One situation, shared problem as probable only | A proven location, or separate unrelated problems |
| A6 Volume drop | Stop one high-volume type on a host with an approved volume check | 75 min | Volume below normal for that hour, naming the contributor | A full outage |

## Group B: needs a separate approval

Not approved. Each test changes a setting, a search, a connection or a resource, so each one needs its own safe
procedure and explicit approval before it runs. The table only lists what the test would prove.

| # | Action | Undo | Limit | OpsX must show | Must not show |
|---|---|---|---|---|---|
| B1 Whole feed stops | Stop the replay in tmux `aster-live` | Start it again with `simulator.sh` | 30 min | Index Broken, affected hosts still visible | Collector or VPN as a cause |
| B2 Allowance passed | In OpsX, lower the approved allowance under today's use. No data is sent | Restore the recorded value | 15 min | Allowance Degraded or Broken, with contributors | Licence and allowance mixed up |
| B3 Search disabled | Disable one approved search in Splunk | Enable it | 15 min | That search Broken, then verified recovery | Any claim about detection quality |
| B4 Search fails | Make one approved search read a missing lookup | Restore it | 20 min | Failure with Splunk's own error | "Success" |
| B5 Connection lost | Remove port 8089 access for OpsX in the security group | Restore the rule | 15 min | Unknown, integration failed, the failing step | Broken, or customer down |
| B6 Low disk | Create a temporary file until 5 to 6 GB is free | Delete it | 20 min | Splunk health warning, disk as likely cause | Data loss claimed |
| B7 Forwarder stops | Stop one Universal Forwarder | Start it | 25 min | That forwarder lost, others fine | All forwarders lost |

## Group C: parked

| Test | Why |
|---|---|
| Wrong timestamps | Needs events with a wrong time in the index. Needs a design that respects the no-generated-data rule |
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

## After Phase 1
Claude reports, from evidence only:

1. What works.
2. What is unreliable.
3. Which problems affect the SOC Engineering workflow.

The team then decides the changes. Nothing is built until those are approved.
