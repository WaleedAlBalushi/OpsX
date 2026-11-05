# 2026-10-29 · Splunk logs, log-aware investigations, cause and impact map

## Splunk logs (Infrastructure → Splunk logs, `/infrastructure/logs`)

Primary question: *what went wrong inside this Splunk, without the noise?*

- **Source:** `splunkd.log` as Splunk indexes it into `_internal` (`sourcetype=splunkd`), read with the connection's read-only token. No shell access, no root rights, no file read on the server. Nothing new is needed on the Splunk side: `_internal` is already a required searchable index.
- **Time range:** 4 h, or any number of days from 1 to 30 (presets 1, 3, 7, 14, 30 plus a box). Splunk keeps `_internal` for 30 days by default.
- **Noise removal:** FATAL, CRIT, ERROR and WARN lines become *patterns*: the same message with numbers, IPs, paths, hex values and ids replaced is one row. When a component wraps another one's message (`IPCBroker - …`), the inner component is used.
- **Classes:** new in the last 24 h, rising (last 24 h ≥ 3× the daily average before), every day, now and then, known noise.
- **Worth a look:** every error (unless it is known noise), and warnings only when they are new or rising. Everything else is folded away, still counted, and can be opened.
- **Known noise:** a short, documented list in `splunkd-patterns.ts` (client hang-ups on the REST port, app licence checks switched off, proxy notices, workload management not available, Python deprecation notices).
- **Summary first:**
  - error count, number of patterns worth a look, new or rising, folded away;
  - errors per 10 min, hour or day;
  - "Where the problems come from" by part of Splunk (click to filter);
  - the top 10 patterns, then "Show all".
- **What it can harm:** each pattern says in plain words what its component does and what can break (general meaning, not a diagnosis).
- **View lines:** the real raw lines of one pattern, newest first; click a line for the full text, with Copy. **All errors:** every FATAL, CRIT and ERROR line in the range, with a level choice, a text filter and Load more.
- **API:**
  - `GET /api/logs/splunkd/:connectionId?range=`: patterns and chart, cached 3 min;
  - `GET /api/logs/splunkd/:connectionId/lines?range&level&component&pattern&q&offset`: 100 lines per page.
- **Safety:** every value that reaches SPL is validated:
  - range from a fixed set;
  - level from a fixed set;
  - component `[A-Za-z0-9_:.-]`;
  - pattern = 32-character md5 hex;
  - text `[A-Za-z0-9 .:/=-]`, at most 60 characters.

  Output is capped: 300 patterns, raw lines cut at 4000 characters.

## Investigations read Splunk's own log

- **Which playbooks:** *Infrastructure Component Health* and *Source Not Reporting* now end with **Splunk's own log**.
- **What it reads:** splunkd.log errors from 30 min before the issue opened until 30 min after. For a silent source, errors on the data path come first (receiving, HEC, indexing, disk, timestamps, event breaking, file and scripted inputs, forwarding).
- **Result:** the conclusion names what the log points to. The top patterns are stored on the investigation (`log`).

## Cause and impact map (issue page)

- **Layout:** left to right, *cause (evidence) → where (Splunk server) → carries (indexes discovery saw) → who is harmed (customers whose approved checks use them)*.
- **Cause boxes:** the check, failing investigation steps, and splunkd.log patterns, which link to Splunk logs.
- **Harm labels:**
  - *confirmed*: a failing check of that customer;
  - *affected now*: it has its own open issue;
  - *possible*: it only shares the server.

  Only links OpsX has evidence for are drawn.

## Not done: commands on servers

Running commands on the servers (SSH or SSM) is a remote command, so it needs a security design and a decision first (AGENTS.md).

## Verified on a real Splunk 10.6 (temporary container, removed afterwards)

- **Setup:** a read-only `opsx_reader` role, user and token; the Connection Doctor passes with the certificate pinned.
- **Logs page:** 166 patterns from the real `_internal` index in about 5 s. Pattern lines, text filter and paging checked; bad filter values get 400.
- **Investigation:**
  - the worker opened a real issue by itself: Splunk health red, IOWait;
  - the investigation read the log around the start ("762 error lines, mostly calls between Splunk's own services");
  - the map showed health report + splunkd.log → Splunk Verify → Aster Finance (confirmed).
- **Checks:** worker log had 0 errors. 114 unit tests; 107 / 107 smoke checks (5 new); screenshots light, dark and phone, with no console errors.
