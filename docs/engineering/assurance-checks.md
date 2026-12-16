# Assurance checks: the complete catalogue

Every check with its evidence, thresholds and answers. The ideas behind it, with diagrams: [engineering logic](README.md).

Every check compares an **approved** baseline item (expected) with **fresh evidence** (actual) and stores a result:
`condition` (healthy · degraded · broken · unknown), `evidence` (fresh · stale · empty · integration_failed ·
not_configured · never_observed), expected, actual, a one-sentence explanation, source time and evaluation time.
Logic: `server/src/assurance/checks.ts` (pure functions, table tests in `checks.test.ts`). Runner: worker job
`assurance-checks`, every 5 minutes. Results are kept 30 days. Paused customers are not checked.

## How expectations are made
1. **Discovery** (`server/src/assurance/discovery.ts`, worker every 6 h or *Run discovery*) stores facts per connection.
2. Facts become **proposals** on the customer's *Baseline* tab, with their source. A discovered value is a candidate,
   not proof of what the customer was promised.
3. A SOC Lead or Admin **approves** or **ignores**. Values that cannot be discovered are entered manually with a
   required source note (stored as approved, provenance `manual`).
4. **Change detection:** if a later discovery finds a different value, OpsX adds a *changed* proposal (next version).
   The approved value stays in use until someone decides. If the value returns to the approved one, the change
   proposal is withdrawn. An ignored value is not proposed again unless it changes.

## Checks
| Kind | Area | Expected | Evidence | Result |
|---|---|---|---|---|
| `ingestion_allowance` | Service | ≤ approved MiB per **customer day** (midnight in the customer's time zone, e.g. Asia/Bahrain) | Customer Splunk's own `license_usage.log` (`type=Usage`, sum of `b` for the index) from local midnight to now | **Healthy** < 80 % · **Degraded** ≥ 80 % · **Broken** ≥ 100 % (exact value; shown percentage is rounded down). **Unknown** when the log has no entry yet today, is more than 15 min behind, or cannot be read |
| `telemetry_index` | Telemetry | New events in the index; silent no longer than its **reporting level** allows | `| tstats max(_time) … by host sourcetype` on the customer's own Splunk, last 24 h — **one search per index per run**, shared by all silence checks. Critical and High levels are checked **every minute**, the others every 5 min | **Healthy** (Reporting) ≤ its usual rhythm · **Degraded** (**Late, needs a check**) later than its usual rhythm (Late threshold) · **Broken** (**Not reporting**) past its level's limit, or no events in 24 h (evidence *empty*). **Unknown** if the search fails. A source set to **Not watched** is not checked and stays listed |
| `telemetry_host` | Telemetry | Same, for one host | Same search, filtered to the host | Same rules |
| `telemetry_sourcetype` | Telemetry | Same, for one log type | Same search, filtered to the sourcetype | Same rules |
| `telemetry_logtype` | Telemetry | One **host + log type** (subject `index/host|sourcetype`) keeps arriving: a host can keep reporting while its traffic or threat logs have stopped | The same newest-event search, filtered to the host and log type, judged together with the host's other approved log types. Proposed only for hosts with 2 or more log types and only for a reliable pattern (see *Expected log types* below) | **Healthy** within its limit · **Degraded** Late (its own rhythm, screen only), or **Partial reporting**: past its limit while the host still sends some of its security data · **Broken** every approved **security** log type of the host is past its limit, even if health logs (system, heartbeat) still arrive, or the host sends nothing · **Unknown** if the search fails |
| `scheduled_search` | Service | An approved scheduled search runs as approved — on time, not skipped, without errors. **Execution only: never proof that the detection works** | Saved-search list (REST, what the read-only account can see) and one `_internal` search per Splunk and window: `sourcetype=scheduler` joined by `sid` with `sourcetype=splunk_search_messages log_level=ERROR` — a run that fails at search time is logged by the scheduler as `success`; only its ERROR message shows it (verified on Splunk 10) | **Healthy** ran on time · **Degraded** runs less often than approved, or 2+ skipped / late / failed runs (1 for hourly or slower) with the last problem in the last 15 min or 3 runs · **Broken** disabled, unscheduled or deleted (**an alarm, never a quiet configuration change**), or no successful run for 2 × its interval · **Unknown** if Splunk cannot be read |
| Search scheduler (per Splunk, not approved — Splunk's own) | Service | The scheduler keeps up | The same `_internal` search over 15 min, every 5 min with the Splunk health job | **Degraded** ≥ 2 skipped and ≥ 5 %, or ≥ 2 late and ≥ 20 % · **Broken** ≥ 50 % skipped (≥ 4 runs), or no runs in 15 min while searches due every ≤ 10 min exist · **Unknown** if unreadable |
| `telemetry_volume` | Telemetry | Last full hour ≥ *N* % (default 50) of the normal for that hour | `| tstats count where index=… by _time span=1h`, 8 days, whole hours only — **one search per index per hour** (cached across runs). Normal = median of the same hour on up to 7 previous days that had data | **Healthy** ≥ N % · **Degraded** < N % · **Broken** < N/2 %. **Unknown** (*never observed*) until 3 previous days have data; a normal below 30 events/h is not judged (Healthy, says so) |
| `telemetry_quality` | Telemetry | Indexed within *N* min of the event time, timestamps correct, events parsed cleanly | Events indexed in the last 60 min (`_index_earliest=-60m`, `_time` −7 d…+1 d, newest 5000): 95th percentile of `_indextime − _time`, events > 5 min in the future, > 1 day old; Splunk's parsing warnings (DateParserVerbose, LineBreakingProcessor, AggregatorMiningProcessor) for the index's log types, one search per Splunk per run | **Degraded** when p95 > N, ≥ 5 % future or > 1 day old, or ≥ 10 parsing warnings and ≥ 1 % of the events · **Broken** only when p95 > 4 × N (mis-timed or badly parsed data is there, so it is not called an outage). **Unknown** (*empty*) when nothing was indexed in 60 min |
| `telemetry_forwarder` | Telemetry | The forwarder holds a connection at least every *N* min (default 15) | `metrics.log group=tcpin_connections`, read by the 5-min Splunk health job | **Healthy** ≤ N min · **Broken** > N min or not seen in 24 h. **Unknown** when the metrics are older than 15 min or cannot be read |
| `index_retention` | Service | Configured retention ≥ approved days | `frozenTimePeriodInSecs` from index settings | Not evaluated on a schedule yet — change detection only. Configuration is not proof of the promise or that old data exists |
| Splunk health report | Per connection | Every feature green | `GET /services/server/health/splunkd/details` (needs `list_health`), every 5 min, for every tested Splunk connection — customer-owned or shared | **Broken** if any feature is red · **Degraded** if any is yellow · **Healthy** if all green. **Unknown** if the report cannot be read or is empty. Covers what Splunk itself watches: disk space, skipped/delayed searches, buckets, ingestion latency, forwarding. Splunk's own thresholds decide — nothing is learned, so no approval |

### Reporting levels (silence checks)

Three timing layers decide when a source counts as Late or Not reporting:

| Layer | Rule |
|---|---|
| 1 · Its own rhythm | Discovery learns the typical gap between minutes with events (95th percentile, 24 h). **Late** = 2 × that gap, at least 5 min, only when it comes before the level's limit |
| 2 · Level by sensitivity | **Critical 10 min** (firewall, EDR, proxy, network detection) · **High 30 min** (Windows/Linux security logs, identity, VPN, email) · **Standard 2 h** (other logs) · **Low 24 h** (batch, daily exports). Suggested from the log type (a host takes its most sensitive log type); never lowered automatically: when the source's **normal pauses** (× 1.5) would not fit, the proposal keeps the level and asks a person for an exception. A normal pause is a silence seen **at least 3 times** in 24 h (the third-longest); one or two longer silences are outages and ask for nothing. A source with fewer than 3 silences uses its longest one |
| 3 · People | Any engineer changes a level (`POST /api/baseline/:id/level`, reason required): a new version with who, when and why; an open issue moves to the new version. **Not watched** (testing only, customer request) stops the check, stays listed and is never counted as covered |

Late is on screen only (Issues, Situations, host report); people are notified when a source is **Not reporting**. Checks
approved before levels existed get one levelled proposal at the next discovery ("Approve all" on Telemetry).
Night/weekend quiet hours: later.

### Monitoring states (added 2026-11-06)
`assurance/states.ts` is the one rule. Not reporting: approved, and the fresh result is Degraded or Broken. Cannot be
evaluated: Unknown, or a result older than 15 min. Approved, no working check: no result yet. Waiting for approval:
proposed. Discovered, no decision: seen by discovery with no item. Reporting: fresh Healthy. Discovery alone never makes
something expected. Settings not checked on a schedule (retention) are counted apart.

### Expected log types (added 2026-11-04, R1)

- **Learning:** once a day per connection (the heaviest read discovery makes), `| tstats count … by index host sourcetype _time span=1h` over 14 days, plus the last 24 h at 1-minute steps for the usual gap. Every host is learned (since 6 Dec 2026); a host with only one log type gets no pair proposal, because its host check already covers that silence (the matrix shows it as "Watched by the host check"). At most 5000 pairs; `tstats` only (index-time fields). The same run reads each pair's licensed bytes (24 h, licence log; empty when Splunk squashed the line) and builds a **host profile** (operating system, version, address, type, role), each answer marked *reported* (the forwarder's connection in `metrics.log`, or WinHostMon `Type=OperatingSystem`) or *inferred* (log type names, an AWS host name), Unknown without evidence (`assurance/host-profile.ts`).
- **First proposal after 2 days, provisional until 7**: from 2 days of history a pair gets its pattern and, if reliable, a proposal marked *Provisional*. A person still approves it. Once 7 days are seen, an approved provisional limit that differs from the final one is proposed again (`settledLimit`). Under 2 days: learning, no proposal.
- **Patterns:** **steady** (events in ≥ 95 % of hours, ≥ 2 days seen) → the host's level limit, Late from its own rhythm, exceptions as for any source · **regular batch** (events on ≥ 85 % of days, median gap ≥ 2 h, longest gap ≤ 1.5 × median + 1 h) → Not reporting after 1.5 × the longest gap + 1 h, at most 24 h · **event-driven** (anything else: threats, failed logins) → **never given an absence limit**; silence proves nothing, it is listed on the page as event-driven · **learning** (< 2 days) → no proposal.
- **Mostly steady (2026-11-06):** events in ≥ 30 % of hours and on ≥ 70 % of days, with pauses of its own. Limit: its longest pause plus a quarter (at least 1 h), at most 96 h. Fits quiet nights, weekends and small sources. Stored as a regular item.
- **Role:** *security* (traffic, threat, authentication …) or *health* (system, status, heartbeat), proposed from the log type name; a person can change it (versioned, with a reason). It decides Broken vs Degraded.
- **Approval:** never automatic. Proposals wait in Telemetry → Sources, grouped by log type ("pan:url on fw01, fw02, fw03"). An engineer can add one by hand (`index/host|sourcetype`, a limit and its source).
- **Investigation:** the Data Pipeline playbook checks whether the host still sends other log types, whether the same log type is missing on other hosts, whether a new log type appeared on the host (possibly renamed), parsing warnings, wrong time, forwarder and queues. It never decides by itself whether the device or Splunk is at fault.
- **Situations:** the same log type lost on several hosts within 30 min is one situation with a *probable shared problem, where not known yet*; one host losing several log types is one situation.
- **KPIs:** *partial security visibility* is counted apart from blind time: once per host per minute, never in a minute the host was already fully blind.
- **Not yet:** event categories inside one log type (event IDs, subtypes); event-driven log types need configuration evidence or an approved test event to be verified.

### Scheduled searches (added 2026-11-04, R2)

- **Scope:** execution health only — on time, not skipped, without errors. Whether the detection logic is right stays
  with detection engineering. Other platforms can plug in later with a connector that brings equivalent execution
  evidence; until then they show *not configured*.
- **Proposed** (discovery, the run read at most once a day over 25 h): enabled searches that run at least daily and ran
  successfully in the last 25 h. A person approves. Only on a customer's own Splunk — searches on a shared Splunk are
  listed with the reason, never assigned to a customer by guess.
- **Late:** started more than 5 min after its scheduled time, or more than half its interval for searches that run
  more often than every 10 min.
- **A disabled, unscheduled or deleted approved search is Broken** (a problem, notified by the usual rules); only a person
  closes it — by re-enabling it or approving the change with a reason. A slower schedule is Degraded and its new value
  waits in Change Approval.
- **Situations:** skipped or silently stopped searches group with their Splunk's scheduler; searches with their own
  clear cause (disabled, own error) are never grouped as one shared cause. Searches never link to data alarms.
- **Not visible:** private searches of other users (a read-only account cannot read them).

### Learned values
- **Silence allowed** (`telemetry_index`, `telemetry_host`, `telemetry_sourcetype`): the reporting level's limit
  (see *Reporting levels* above), with the Late threshold from the source's rhythm. Proposed once; after approval it
  is owned by people (no automatic change proposals).
- **Customer allowance** (`customer_allowance`, ADR-0025): never learned; a person enters the contract's daily total.
  Usage = the customer's dedicated Splunks whole plus its assigned indexes on shared Splunks, from each Splunk's
  `license_usage.log`, summed. Same thresholds as the index allowance (80 % / 100 %). One unreadable part → Unknown
  (integration failed); the oldest newest-entry decides Stale. Tests: `customer-usage.test.ts`.
- **Allowance** (`ingestion_allowance`, an optional index allowance): the central monitor's configured `plan_mib`. The customer is matched by the
  index found on that customer's own Splunk, otherwise by exact customer name; ambiguous matches stay unmatched.
  The monitor's own daily usage (UTC day) is no longer used for the check: the customer's day is local.

- **Volume within normal** (`telemetry_volume`): proposed only when an index has data on at least 3 of the last
  7 days and about 100 events per hour or more. Threshold 50 % of normal (Broken below 25 %).
- **Data quality** (`telemetry_quality`): allowed delay = 3 × the 95th percentile measured over a 24 h sample,
  between 5 and 60 min.
- **Forwarder connected** (`telemetry_forwarder`): every forwarder seen in 24 h on a customer's own Splunk, 15 min.

### Evidence rules
- Overall status: Broken > Degraded > Unknown > Healthy. A Broken item is never hidden by Unknown ones. A latest
  result older than 15 minutes counts as Unknown (checks not running).
- A connection failure is Unknown for every check on it, never Broken.

## Why? (investigation)
When the allowance is **Degraded or Broken**, the same check investigates (`assurance/investigate.ts`, pure, tested):
two read-only searches of the customer Splunk's licence log give today's usage **by sourcetype and host**, the
**same window yesterday** (local midnight → check time, minus 24 h) and **MiB per hour** today. The result names the
largest source and the biggest increase, e.g. *"Same time yesterday: 8 MiB, today 20 MiB (+150%). Largest:
sourcetype osquery:results (60%) … Biggest increase: osquery:results 3 → 12 MiB."* The one-line summary is added
to the explanation; the tables and the hourly chart (with the even-pace line for the allowance) are under **Why?**
on the Issues page and the Baseline tab. If the investigation itself fails, the check result stays and says so.

## Issues
Splunk health issues close after 12 Healthy checks in a row (1 h), so a flipping condition stays one problem. All
others close after 3.

Every check result keeps one **issue** current (`issues` table, `GET /api/issues`, page *Issues*):
- opened on the first Broken, Degraded or Unknown result; updated while it stays that way; closed on Healthy;
- closed when its item is no longer approved or the customer is paused;
- issues that share one probable root cause are grouped into one situation (below), so one unreachable Splunk is one
  situation, not 48 alarms;
- an empty list is only called "all clear" when checks ran in the last 15 minutes.

## AWS conditions (worker job `aws-checks`, `server/src/aws/aws-checks.ts`)

Only what AWS itself reports, from OpsX's stored AWS reads; same issue engine and verified-recovery rule.

| Condition | Result | No verdict when |
|---|---|---|
| EC2 instance or system status check `impaired` | Broken | not running, reading older than 20 min, initializing / insufficient data |
| CloudWatch alarm in `ALARM` (the alarm's own threshold) | Degraded | `INSUFFICIENT_DATA` |
| Active HIGH / CRITICAL finding (Security Hub, GuardDuty, Inspector, Access Analyzer) | Degraded / Broken | resolved, archived, suppressed |
| Budget actual spend ≥ limit (AWS Budgets) | Degraded | no limit or spend, read older than 48 h |
| EC2 inventory unreadable in a Region (denied, failing, no success for 3 h) | Unknown, evidence `integration_failed` ("AWS evidence unavailable", never "resource down") | — |

Customer: the AWS account's only customer, otherwise shared. A condition AWS no longer reports recovers like any other.

## Situations (correlation and probable root cause)
Every worker cycle (after the checks) `correlate.ts` puts every open issue into a **situation**: one probable root
cause and the alarms that follow from it. Rules in `situations.ts`, explicit and tested, no AI:

| Rule | Detail |
|---|---|
| Linked | Started within **30 min** of each other **and** on the same path: same Splunk (customers are not compared: on a shared Splunk, several customers' problems can form one situation, which then has no single customer), and one of: the Splunk server's health explains sources only when a failing part is on the data path (forwarding, inputs, indexing, queues, disk, ingestion — never IOWait or search alone, whatever the colour); a forwarder explains a host with the same name (*same host*) or silence/volume on the same Splunk (*same Splunk, same time*); sources in the same index, or silent together; volume with its own index; quality with quality |
| Not linked | OpsX not able to read a Splunk is never linked to a Broken source (cannot read ≠ outage). Licence allowance stays alone |
| Cannot read | All open "cannot read" alarms of one Splunk are one situation, whenever each opened. **Several** Splunks unreadable within 30 min = one situation "on OpsX's side", stated as a hypothesis |
| Probable root cause | The highest link on the path: OpsX access → Splunk server → forwarder → source → volume/quality; a whole index before one of its hosts; then the earliest |
| Potentially affected | Approved checks on the same path with no open issue, closest to their own limit first |
| Impact | Measured only: sources blind and for how long, the server/forwarder/volume findings |
| Ruled out | Steps of the root issue's investigation that test a cause and came back healthy (scope questions such as "is any source still sending?" are not listed) |
| Changes | Approved/done change requests on the customer or server, and changed expectations (new version), within 2 h of the root's start |
| Placement | Worked out again every cycle (alarms change while open). Each group keeps the situation id holding most of its alarms; a situation emptied this way is recorded as merged. **Split** and **Merge** (engineer and above, audited) pin the alarms: the worker never undoes a person's grouping. Merge only within one customer |
| Closing | A situation closes when it has no open issue. It is **resolved** only when every issue closed by verified recovery; closed because its checks are no longer watched or its connection was removed, it says "not a verified recovery" and nobody is told it is resolved |

Situations are stored (`situations`, `issues.situation_id`) so links, notifications and history keep one id.
API: `GET /api/situations`, `GET /api/situations/:id`, `POST /api/situations/:id/{acknowledge,assign,notes,split,merge,cause}`
(acknowledge, assign and notes also accept an issue id = that issue's situation).

### Known problems — "Seen before" (added 2026-11-05, R3)

- **Confirmed cause** (after verified recovery only; refused before): a cause from a fixed list, **whose side**
  (customer side · our side · not determined — defaulted from the cause, changeable) and **what was done** (optional,
  shown next time). Recorded with who and when, audited. SOC engineering owns what reaches us and our side; the
  customer owns its devices, their configuration, its network and its planned work.
- **Matching** (explicit rules, every cycle with the situation analysis): past situations of the last 180 days that
  ended in verified recovery and have a confirmed cause, **same customer only** (a shared Splunk: same Splunk).
  *Strong:* the same check (same host + log type, index, host, search …), or the same kind of problem on the same
  Splunk (scheduler kept apart from health). *Possible:* the same kind of check, another subject (the same log type on
  another host). At most 3, strong and newest first.
- **Shown** on the Situation and Issue pages and as one line in the notification — always "not proof it is the same cause".
- **KPIs:** causes recorded of verified situations, by side, and how many came back (by side).

## Playbooks and notifications
New or worsening issues are investigated automatically by a read-only playbook. Notifications (email) are about **situations**,
not single issues, for live customers and shared servers: once when it opens (root cause, effects, impact, ruled
out, change at the time), again only when it gets worse (Broken, or a root cause higher up the path), and when it
is resolved. Maintenance windows mute it.

## Not covered

Retention in practice (only the setting is watched), HEC input health by itself, and event categories inside a log type. The full list: [limitations](../product/limitations.md).
