# Engineering logic: how OpsX decides

How OpsX reaches each conclusion: the evidence it needs, the rule, and what it does when evidence is missing. Every rule is ordinary code with tests; there is no AI in any verdict ([ADR-0003](../decisions/ADR-0003-deterministic-assurance.md)).

The complete catalogue of checks with every threshold: [assurance-checks.md](assurance-checks.md).

## 1. Two answers, never one

| Question | Values |
|---|---|
| **Condition:** is the promise met? | Healthy · Degraded · Broken · Unknown |
| **Evidence:** can the answer be trusted? | fresh · stale · empty · integration failed · not configured · never observed |

| What is known | What OpsX says |
|---|---|
| Nothing arrived, and Splunk answered | Broken, evidence fresh |
| Splunk didn't answer | **Unknown**, integration failed. Never Broken: not being able to read isn't an outage |
| The last result is older than 15 minutes | **Unknown**, stale. An old green isn't green |
| The check never had data | **Unknown**, never observed |
| One part is Broken, others Unknown | Broken. Unknown never hides a known failure |

Words for certainty, used the same way on every page and in reports:

| Word | Meaning |
|---|---|
| **Confirmed** | Read directly, or a person confirmed it |
| **Suspected** | A rule supports it; it could be wrong, and OpsX says what would disprove it |
| **Unknown** | There should be an answer, but the evidence isn't there |
| **Not available** | OpsX can't get this evidence (no permission, not supported) and says why |

### Why a customer is Broken when Splunk is healthy

A customer takes its **worst current check** across three areas: its telemetry (sources, log types, volume, quality, forwarders), its service (allowances and retention) and its Splunk (health report). One broken check is enough: a healthy Splunk doesn't prove that a firewall still sends to it. Closed problems don't count, and a result older than 15 minutes counts as Unknown, not as its last value.

The customer's card and page name the checks that decide the state, since when, and what each one found ([charts.controller.ts](../../server/src/assurance/charts.controller.ts), `whyOf`). Problems of servers and AWS accounts are shown beside it, not mixed in.

## 2. The loop

<!-- diagram: engineering/monitoring-lifecycle -->
```mermaid
%% Purpose: the loop OpsX runs for every expectation, from learning to verified recovery.
flowchart LR
  learn["Learn<br/>discovery, every 6 h"]
  approve["Approve<br/>a person decides"]
  watch["Watch<br/>checks, every 1 to 5 min"]
  explain["Explain<br/>problem, investigation, situation"]
  fix["Fix<br/>outside OpsX, or as an<br/>approved operation"]
  verify["Verify<br/>3 healthy checks in a row"]
  learn --> approve --> watch
  watch -->|"Healthy"| watch
  watch -->|"anything else"| explain --> fix --> verify
  verify -->|"recovered"| watch
  verify -->|"not healthy again"| explain
  learn -.->|"new facts become new proposals"| approve
```

<sub>Source: [monitoring-lifecycle.mmd](../diagrams/engineering/monitoring-lifecycle.mmd) · [SVG](../diagrams/engineering/monitoring-lifecycle.svg)</sub>
<!-- /diagram -->

## 3. Baselines: what is expected

<!-- diagram: engineering/baseline-lifecycle -->
```mermaid
%% Purpose: the life of one expectation. An approved row is never edited; a change is a new version.
stateDiagram-v2
  direction LR
  state "Discovered fact" as fact
  state "Proposed" as proposed
  state "Approved, version n" as approved
  state "Ignored" as ignored
  state "Superseded" as old
  state "Not watched" as off
  [*] --> fact: discovery
  fact --> proposed: a rule turns it into an expectation
  proposed --> approved: SOC lead or admin approves
  proposed --> ignored: ignored
  ignored --> proposed: only if the value changes
  approved --> proposed: discovery finds another value (version n + 1)
  approved --> old: the new version is approved
  approved --> off: engineer, with a reason
  off --> approved: level set again
  old --> [*]
```

<sub>Source: [baseline-lifecycle.mmd](../diagrams/engineering/baseline-lifecycle.mmd) · [SVG](../diagrams/engineering/baseline-lifecycle.svg)</sub>
<!-- /diagram -->

Discovery ([discovery.ts](../../server/src/assurance/discovery.ts)) stores facts. Rules in [baseline.ts](../../server/src/assurance/baseline.ts) turn facts into proposals. **Nothing becomes expected until a person approves it.** Each change is a new version with who, when and why.

| Discovered | Becomes a proposal |
|---|---|
| Rhythm of an index, host or log type | Maximum silence, from a level that fits the log type |
| Hourly volume on 3 or more of the last 7 days, about 100 events an hour or more | At least 50% of normal |
| 95th percentile of the indexing delay over 24 h | 3 × that value, between 5 and 60 minutes |
| A forwarder seen in 24 h | A connection at least every 15 minutes |
| An enabled search that runs daily or more often and succeeded | It keeps running as scheduled |
| The central monitor's plan for an index | An allowance for that index |

Nobody proposes the customer's daily allowance: a person enters it from the contract.

## 4. Telemetry assurance

### Levels

A source is **Not reporting** when its newest event is older than its level allows.

| Level | Limit | Typical log types |
|---|---|---|
| Critical | 10 min | Firewall, EDR, proxy, network detection |
| High | 30 min | Windows and Linux security logs, identity, VPN, email |
| Standard | 2 h | Other logs |
| Low | 24 h | Daily exports |
| Not watched | — | By a person's decision, with a reason; stays visible |

**Late** comes earlier: `max(5 min, 2 × the 95th percentile of its usual gap)`, if that is below the limit. Late shows on screen; nobody is notified.

<!-- diagram: engineering/source-failure-detection -->
```mermaid
%% Purpose: one silence check, from the search to the verdict.
flowchart TB
  q["| tstats max(_time)<br/>for the index, host or log type"]
  a{"Did Splunk answer?"}
  n{"Any event in 24 h?"}
  l{"Newest event older<br/>than the limit?"}
  t{"Older than the<br/>Late threshold?"}
  unk["Unknown<br/>evidence: integration failed.<br/>Never Broken"]
  brk["Broken<br/>not reporting"]
  deg["Degraded<br/>Late: on screen only"]
  ok["Healthy<br/>evidence: fresh"]
  q --> a
  a -->|"no"| unk
  a -->|"yes"| n
  n -->|"no"| brk
  n -->|"yes"| l
  l -->|"yes"| brk
  l -->|"no"| t
  t -->|"yes"| deg
  t -->|"no"| ok
  classDef bad fill:#fdeceb,stroke:#b42318
  classDef warn fill:#fff8e6,stroke:#e0b54a
  classDef good fill:#e6f3f2,stroke:#0b7a75
  classDef q fill:#f5f7fb,stroke:#8f9bb3,stroke-dasharray:4 3
  class brk bad
  class deg warn
  class ok good
  class unk q
```

<sub>Source: [source-failure-detection.mmd](../diagrams/engineering/source-failure-detection.mmd) · [SVG](../diagrams/engineering/source-failure-detection.svg)</sub>
<!-- /diagram -->

*Simulated example (lab):* `fw01` usually sends every few seconds. Its level is Critical. At 09:41 it stops. From 09:46 it is Late, at 09:51 Not reporting. The problem says: "No new events from host fw01 for 10 minutes; expected every 10."

### Host and log type pairs

A host can look healthy while one log type has stopped. So each pair gets its own expectation, if its pattern allows one:

<!-- diagram: engineering/telemetry-analysis -->
```mermaid
%% Purpose: how one host and log type becomes an expectation, or deliberately doesn't.
flowchart TB
  h["14 days of hourly counts<br/>for one host + log type"]
  d{"Seen on fewer<br/>than 2 days?"}
  s{"Events in at least<br/>95% of hours?"}
  r{"On 85% of days, regular gaps<br/>of 2 h or more?"}
  m{"Events in 30% of hours<br/>and on 70% of days?"}
  learn["Learning<br/>no proposal"]
  steady["Steady<br/>the level's limit, Late from its own rhythm"]
  batch["Regular batch<br/>1.5 × longest gap + 1 h, at most 24 h"]
  mostly["Mostly steady<br/>longest pause + 25%, at least 1 h, at most 96 h"]
  event["Event-driven<br/>silence proves nothing: never a limit"]
  prop(["Proposed for a person to approve.<br/>Provisional until 7 days are seen"])
  h --> d
  d -->|"yes"| learn
  d -->|"no"| s
  s -->|"yes"| steady --> prop
  s -->|"no"| r
  r -->|"yes"| batch --> prop
  r -->|"no"| m
  m -->|"yes"| mostly --> prop
  m -->|"no"| event
```

<sub>Source: [telemetry-analysis.mmd](../diagrams/engineering/telemetry-analysis.mmd) · [SVG](../diagrams/engineering/telemetry-analysis.svg)</sub>
<!-- /diagram -->

An event-driven log type (threat alerts, failed logins) never gets a limit: silence proves nothing there. The [matrix](../../web/src/app/matrix.tsx) shows it as "Seen, not expected".

A missing pair is **Degraded** (partial reporting) while the host still sends other security logs, and **Broken** when all its approved security log types are gone, even if health logs still arrive.

### When a log type goes missing

<!-- diagram: engineering/missing-log-investigation -->
```mermaid
%% Purpose: what the Data Pipeline playbook asks, in order, when an expected log type stops.
flowchart TB
  s["A log type stopped<br/>firewall · traffic logs"]
  q1{"Does the host still send<br/>other log types?"}
  q2{"Is the same log type missing<br/>on other hosts?"}
  q3{"Did a new log type appear<br/>on the host after it?"}
  q4{"Parsing warnings, blocked queues<br/>or a lost forwarder?"}
  c1["The whole host is silent:<br/>device, agent or network"]
  c2["A shared cause:<br/>profile, add-on or collector"]
  c3["Possibly renamed:<br/>add-on update or parsing change"]
  c4["Splunk or the forwarder<br/>is on the path"]
  c5["Not visible from Splunk:<br/>check the device's log settings"]
  o(["Probable cause, what was ruled out,<br/>the next step, and every search used"])
  s --> q1
  q1 -->|"no"| c1
  q1 -->|"yes"| q2
  q2 -->|"yes"| c2
  q2 -->|"no"| q3
  q3 -->|"yes"| c3
  q3 -->|"no"| q4
  q4 -->|"yes"| c4
  q4 -->|"no"| c5
  c1 & c2 & c3 & c4 & c5 --> o
```

<sub>Source: [missing-log-investigation.mmd](../diagrams/engineering/missing-log-investigation.mmd) · [SVG](../diagrams/engineering/missing-log-investigation.svg)</sub>
<!-- /diagram -->

### Volume and quality

| Check | Rule |
|---|---|
| Volume | Last full hour ÷ median of the same hour on up to 7 earlier days. Below 50%: Degraded. Below 25%: Broken. Needs 3 days; below 30 events an hour no verdict |
| Quality | Over the last 60 min: 95th percentile of `_indextime − _time` above its limit, 5% or more events in the future or over a day old, or 10 parsing warnings and 1% of events: Degraded. Delay above 4 × the limit: Broken |

Median, not average: one huge day can't move "normal".

### Blind spots

Coverage is also a result. [Blind spots](../../server/src/assurance/workspaces.controller.ts) lists what OpsX **can't** vouch for: expectations waiting for approval, checks without a result, sources nobody decided about, periods in which the worker wasn't running, and evidence the Splunk role can't read. Each says what would close it.

## 5. Delivery checks

"Did we receive the firewall's logs on Tuesday night?"

<!-- diagram: engineering/delivery-check -->
```mermaid
%% Purpose: answering "did we receive X between T1 and T2" with proof.
flowchart LR
  q["Question<br/>source, from, to (at most 31 days)"]
  s1["Events per bucket<br/>by event time, with latest index time"]
  s2["Events by index time<br/>received in the window, after it"]
  k["What the index still keeps<br/>retention and oldest event"]
  g["Gaps: empty buckets longer than<br/>the source's Late threshold"]
  l["Late: indexed later than<br/>the Late threshold"]
  n["Older than kept:<br/>not verifiable, never zero"]
  v["Verdict in plain words"]
  p["Canonical JSON → SHA-256 → Ed25519"]
  o(["Stored proof DC-nnnn<br/>printed, exported, verifiable"])
  q --> s1 & s2 & k
  s1 --> g & l
  k --> n
  g & l & n & s2 --> v --> p --> o
```

<sub>Source: [delivery-check.mmd](../diagrams/engineering/delivery-check.mmd) · [SVG](../diagrams/engineering/delivery-check.svg)</sub>
<!-- /diagram -->

| Term | Rule ([delivery.ts](../../server/src/assurance/delivery.ts)) |
|---|---|
| Bucket | Finer for short windows; the resolution of a gap is one bucket |
| Gap | Empty buckets in a row, at least as long as the Late threshold, and at least two |
| Late | Latest index time in a bucket minus the bucket's end, above the Late threshold |
| Not verifiable | Before the later of "now minus retention" and the index's oldest event. Shown apart, never as zero |

*Simulated example:* 24 hours, 115,780 events, one gap of 95 minutes, one period indexed up to 47 minutes late. Verdict: "sent 115,780 events, but 95 minutes are missing even now and one period arrived up to 47 min late."

## 6. Ingestion and licence

<!-- diagram: engineering/ingestion-analysis -->
```mermaid
%% Purpose: how today's usage is measured, compared and explained.
flowchart TB
  subgraph src["What counts for the customer"]
    a["Dedicated Splunk: all of it"]
    b["Shared Splunk: only assigned indexes"]
  end
  log["license_usage.log, type=Usage<br/>from the customer's midnight"]
  part{"Every part readable<br/>and newer than 15 min?"}
  unk["Unknown or Stale<br/>a partial total would look too low"]
  sum["Total today, MiB"]
  cmp["Against the approved allowance"]
  r1["Below 80%: Healthy"]
  r2["80% or more: Degraded"]
  r3["100% or more: Broken"]
  why["Why: by host and log type,<br/>against the same hours yesterday"]
  proj["End of day at this pace<br/>needs 4 h; low confidence before noon"]
  a & b --> log --> part
  part -->|"no"| unk
  part -->|"yes"| sum --> cmp --> r1 & r2 & r3
  r2 & r3 --> why
  sum --> proj
```

<sub>Source: [ingestion-analysis.mmd](../diagrams/engineering/ingestion-analysis.mmd) · [SVG](../diagrams/engineering/ingestion-analysis.svg)</sub>
<!-- /diagram -->

Three limits stay apart ([ADR-0025](../decisions/ADR-0025-customer-allowance.md)): the **customer allowance** (the contract), the **licence** of each Splunk (what Splunk enforces) and optional **index allowances** inside the customer's.

- The day starts at midnight in the customer's time zone.
- **End of day** = used ÷ hours passed × 24. Not before 4 hours; low confidence before 12.
- **Unusual day:** expected total above 1.5 × or below 0.5 × the median of finished days, after 7 days of history.
- **Disk:** days until the floor come from a straight line through at least 12 points over 72 hours, only if the fit is good (R² ≥ 0.7) and the value falls.

## 7. Scheduled searches

<!-- diagram: engineering/scheduled-search-monitoring -->
```mermaid
%% Purpose: judging whether an approved search ran. Not whether its detection is right.
flowchart TB
  st["Saved-search list over REST"]
  run["Scheduler log joined with<br/>ERROR search messages by sid"]
  e{"Exists, enabled<br/>and scheduled?"}
  f{"Successful run within<br/>2 × its interval?"}
  o{"Less often than approved, or<br/>repeated skips, delays, errors?"}
  b1["Broken: disabled, unscheduled or deleted"]
  b2["Broken: no successful run"]
  d["Degraded"]
  h["Healthy: ran on time"]
  st --> e
  run --> f
  e -->|"no"| b1
  e -->|"yes"| f
  f -->|"no"| b2
  f -->|"yes"| o
  o -->|"yes"| d
  o -->|"no"| h
```

<sub>Source: [scheduled-search-monitoring.mmd](../diagrams/engineering/scheduled-search-monitoring.mmd) · [SVG](../diagrams/engineering/scheduled-search-monitoring.svg)</sub>
<!-- /diagram -->

OpsX proves that a search **ran**, not that its detection is right. A run that fails while searching is logged by Splunk as a success; only its ERROR message shows it, so OpsX joins both by search id.

Late: more than 5 minutes after its time, or more than half its interval for searches that run more often than every 10 minutes.

## 8. Splunk diagnostics

<!-- diagram: engineering/splunk-diagnostics -->
```mermaid
%% Purpose: turning splunkd.log into the few lines worth a look.
flowchart TB
  raw["_internal sourcetype=splunkd<br/>WARN, ERROR, FATAL"]
  pat["Grouped into patterns<br/>numbers and ids removed"]
  noise{"On the known<br/>noise list?"}
  cls{"First seen in 24 h, or 3 ×<br/>the daily average?"}
  fold["Folded under Known noise<br/>still visible"]
  look["Worth a look<br/>errors always; warnings if new or rising"]
  steady["Background, steady"]
  mean["What the component does,<br/>and what it can harm"]
  raw --> pat --> noise
  noise -->|"yes"| fold
  noise -->|"no"| cls
  cls -->|"yes, or an error"| look --> mean
  cls -->|"no"| steady
```

<sub>Source: [splunk-diagnostics.mmd](../diagrams/engineering/splunk-diagnostics.mmd) · [SVG](../diagrams/engineering/splunk-diagnostics.svg)</sub>
<!-- /diagram -->

The list of known noise is short on purpose, and each entry stays visible ([splunkd-patterns.ts](../../server/src/assurance/splunkd-patterns.ts)).

## 9. Problems

<!-- diagram: engineering/problem-lifecycle -->
```mermaid
%% Purpose: the states of a problem. Acknowledged is not recovered.
stateDiagram-v2
  state "Open" as open
  state "Acknowledged" as ack
  state "Recovering" as rec
  state "Closed: verified recovery" as closed
  state "Closed: no longer watched" as nowatch
  [*] --> open: first result that isn't Healthy
  open --> ack: a person takes it
  open --> rec: one healthy check
  ack --> rec: one healthy check
  rec --> open: not healthy again
  rec --> closed: 3 healthy in a row (12 for Splunk health and other platform conditions)
  open --> nowatch: check removed or customer paused
  closed --> [*]
  nowatch --> [*]
  note right of nowatch: never called a recovery
```

<sub>Source: [problem-lifecycle.mmd](../diagrams/engineering/problem-lifecycle.mmd) · [SVG](../diagrams/engineering/problem-lifecycle.svg)</sub>
<!-- /diagram -->

A problem opens on the first result that isn't Healthy, also on Unknown: silence about a check must be visible. It stays one problem while it lasts, with its history.

### Grouping and probable cause

<!-- diagram: engineering/problem-correlation -->
```mermaid
%% Purpose: how open problems become one situation with a probable cause. Customers are not compared: on a shared Splunk, problems of different customers can form one situation, which then belongs to no single customer.
flowchart TB
  i["All open problems"]
  t{"Started within 30 min<br/>of each other?"}
  p{"On the same path: same Splunk,<br/>forwarder, host or index?<br/>Customers are not compared"}
  g["One situation"]
  alone["Its own situation"]
  order["Probable cause = the highest link:<br/>1 OpsX access<br/>2 Splunk server<br/>3 forwarder<br/>4 source (whole index before one host)<br/>5 volume and quality"]
  eff["Everything below it<br/>is an effect"]
  add["Added facts: what is affected, what was ruled out,<br/>changes in the 2 h before, seen before"]
  person["A person may split or merge,<br/>never two customers' situations;<br/>the worker never undoes it"]
  note["Notify once: when it opens,<br/>gets worse, or is resolved"]
  i --> t
  t -->|"no"| alone
  t -->|"yes"| p
  p -->|"no"| alone
  p -->|"yes"| g --> order --> eff --> add --> note
  person -.-> g
```

<sub>Source: [problem-correlation.mmd](../diagrams/engineering/problem-correlation.mmd) · [SVG](../diagrams/engineering/problem-correlation.svg)</sub>
<!-- /diagram -->

*Simulated example:* a forwarder loses its connection. Within 12 minutes OpsX sees the forwarder gone, two hosts silent and an index below its normal volume. One situation: "Forwarder lost", with three effects. One email, not four.

- **Never grouped:** "can't read" with "Broken"; a licence overrun with anything.
- **Customers are not compared.** Grouping follows the Splunk, the time and the path
  ([situations.ts](../../server/src/assurance/situations.ts) `linkBetween`). On a shared Splunk, problems of different
  customers can form one situation, and "can't read" alarms of several Splunks always do. Such a situation belongs to no
  single customer, so the facts that need one (checks that may be hit next, changed expectations) are left out
  ([correlate.ts](../../server/src/assurance/correlate.ts)). A person can't merge situations of two customers, and
  accounts limited to some customers can't open situations.
- **Several Splunks unreadable at once** is one situation "on OpsX's side", as a hypothesis.
- **Seen before:** earlier situations of the same customer (with no single customer: of the same Splunk), in the last 180 days, that recovered and have a confirmed cause. It is a hint, not proof.

### Automatic investigations

<!-- diagram: engineering/investigation -->
```mermaid
%% Purpose: an automatic investigation, from the problem to its conclusion.
sequenceDiagram
  autonumber
  participant W as Worker (runner)
  participant P as Playbook
  participant S as Customer Splunk
  participant D as Database
  actor E as Engineer
  W->>D: problem opened or got worse
  W->>P: choosePlaybook(kind)
  loop every step of the playbook
    P->>S: one read-only search or REST read
    S-->>P: answer, or why there is none
    P->>P: step result: ok, finding, or unknown
  end
  P->>P: pure function draws the conclusion
  P->>D: steps with their searches, probable cause, ruled out, next checks
  E->>D: opens the problem
  Note over E,D: the cause stays a hypothesis until a person confirms it after recovery
```

<sub>Source: [investigation.mmd](../diagrams/engineering/investigation.mmd) · [SVG](../diagrams/engineering/investigation.svg)</sub>
<!-- /diagram -->

| Playbook | Starts when | Answers |
|---|---|---|
| Source not reporting | A host, index or log type is Broken | One source or the whole feed? Is Splunk healthy? What did it log around the start? |
| Data pipeline | Volume, quality, forwarder or log type isn't Healthy | Which source dropped or is late, and where on the path it breaks |
| Ingestion capacity | The allowance is Degraded or Broken | Which sources make up today, against the same time yesterday |
| Infrastructure health | Splunk's health report is red or yellow | Splunk's reasons, disk against its 5 GB minimum, CPU, memory |
| Scheduled search | An approved search or the scheduler isn't Healthy | Disabled, changed, skipped or failing, and why |
| OpsX can't read | Reading fails | Which step of the Connection Doctor fails, and how to fix it |

Playbooks only read. The conclusion names what was found, what was ruled out, what OpsX can't see from there, and the next check for a person.

### Recovery

<!-- diagram: engineering/recovery-verification -->
```mermaid
%% Purpose: why a fixed problem isn't closed at once, and what is checked afterwards.
sequenceDiagram
  autonumber
  participant C as Check
  participant R as Runner
  participant D as Problem
  participant S as Splunk
  C->>R: Healthy, fresh evidence
  R->>D: healthy 1 of 3, state Recovering
  C->>R: Healthy
  R->>D: healthy 2 of 3
  alt the next check isn't Healthy
    C->>R: Broken
    R->>D: back to Open, count starts again
  else Healthy again
    C->>R: Healthy
    R->>D: closed, verified recovery
    R->>S: 10 min later: search the silent period again, minute by minute
    S-->>R: arrived late, or never
    R->>D: blind time split into late and lost
  end
```

<sub>Source: [recovery-verification.mmd](../diagrams/engineering/recovery-verification.mmd) · [SVG](../diagrams/engineering/recovery-verification.svg)</sub>
<!-- /diagram -->

Acknowledged isn't recovered, and changing an expectation isn't recovered either: the open problem moves to the new version.

### Impact

The [topology](../../server/src/assurance/topology-model.ts) knows how a link carries failure: *flow* (data passes through), *depends* (needs it), or *none*. From a failed node it lists what could be reached and marks each as **confirmed** (its own evidence shows a problem), **possible** (no evidence either way) or **clear** (its own fresh check is healthy).

### Maintenance

A window for a customer or a Splunk mutes notifications. Checks, problems and evidence go on being recorded.

## 10. Servers and infrastructure

A server has separate answers, and one never stands in for another: **power**, **connection**, **applications**, **files** and **commands** ([status.ts](../../server/src/execution/status.ts)).

<!-- diagram: engineering/server-status -->
```mermaid
%% Purpose: how a server's power and connection are decided as two separate answers.
flowchart TB
  aws["AWS inventory<br/>instance state, read every 15 min"]
  ssm["Systems Manager<br/>agent online, every 5 min"]
  ssh["SSH<br/>sign-in with the pinned key, every 5 min"]
  fresh{"AWS read<br/>within 45 min?"}
  reach{"Answered<br/>within 20 min?"}
  pw["Power<br/>Running · Starting · Stopping · Stopped"]
  run["Power: Running<br/>it answered, so it runs"]
  unkp["Power: Unknown<br/>never guessed from silence"]
  ok["Connection: Reachable"]
  bad["Connection: Unreachable<br/>with the last time it answered"]
  unk["Connection: Unknown<br/>no way in, or OpsX couldn't ask"]
  aws --> fresh
  fresh -->|"yes"| pw
  fresh -->|"no, or not in AWS"| reach
  ssm --> reach
  ssh --> reach
  reach -->|"yes"| ok
  ok -.->|"proves"| run
  reach -->|"no"| bad
  bad -.->|"proves nothing about"| unkp
  reach -->|"not asked"| unk
  classDef u fill:#f2f4f7,stroke:#667085
  class unkp,unk u
```

<sub>Source: [server-status.mmd](../diagrams/engineering/server-status.mmd) · [SVG](../diagrams/engineering/server-status.svg)</sub>
<!-- /diagram -->

| Situation | Power | Connection |
|---|---|---|
| AWS says running, the agent doesn't answer | Running | Unreachable |
| AWS says stopped | Stopped | Not a problem: a stopped server can't answer |
| Not in AWS, doesn't answer | **Unknown** | Unreachable, with the last time it answered |
| Not in AWS, answers | Running | Reachable |
| AWS was read too long ago | Unknown, unless it answers | As checked |
| AWS doesn't answer OpsX | As last read | Unknown: that says nothing about the server |

<!-- diagram: engineering/infrastructure-investigation -->
```mermaid
%% Purpose: where the facts about a server's health come from, and how they meet.
flowchart LR
  subgraph s1["Splunk says"]
    hr["Health report<br/>features and reasons"]
    intr["_introspection<br/>CPU, memory, disk, processes"]
  end
  subgraph s2["AWS says"]
    st["Status checks"]
    cw["CloudWatch alarms and metrics"]
    ct["CloudTrail and configuration changes"]
  end
  subgraph s3["The server says"]
    svc["Service state, splunkd.log"]
    fs["Filesystem use, files"]
  end
  match["Matched by address or EC2 instance id.<br/>No clear match: kept apart"]
  out["One workspace per server:<br/>state, cause candidates, recent changes,<br/>each fact with its source and age"]
  s1 & s2 & s3 --> match --> out
```

<sub>Source: [infrastructure-investigation.mmd](../diagrams/engineering/infrastructure-investigation.mmd) · [SVG](../diagrams/engineering/infrastructure-investigation.svg)</sub>
<!-- /diagram -->

CloudWatch knows no memory or disk use without an agent. Splunk reports both for its own host, so OpsX takes them from there, but only when the host match is unambiguous.

## 11. AWS security findings

<!-- diagram: engineering/security-finding -->
```mermaid
%% Purpose: from AWS configuration to a finding, with what it does and doesn't prove.
flowchart TB
  cfg["Configuration read from AWS"]
  subgraph path["Exposure needs all four"]
    ip["Public address"]
    rt["Route to an internet gateway"]
    acl["Network ACL allows the port"]
    sg["Security group allows it from anywhere"]
  end
  hyg["Settings: root MFA, old keys,<br/>public buckets, encryption, logging"]
  aws["Findings of AWS itself<br/>GuardDuty, Security Hub, Inspector"]
  c1["Exposure path<br/>configured, never tested"]
  c2["Configuration fact"]
  c3["Reported by AWS"]
  unread["Not read: Unknown,<br/>with the missing permission"]
  g["Grouped by root cause: what it means,<br/>how sure, what to do, how to verify"]
  cfg --> path --> c1 --> g
  cfg --> hyg --> c2 --> g
  aws --> c3 --> g
  cfg -.->|"denied or failing"| unread --> g
```

<sub>Source: [security-finding.mmd](../diagrams/engineering/security-finding.mmd) · [SVG](../diagrams/engineering/security-finding.svg)</sub>
<!-- /diagram -->

"Reachable from the internet" needs all four settings together ([exposure.ts](../../server/src/aws/exposure.ts)), and even then OpsX says *configured as reachable*: it never tests, so no finding carries the class *verified*. One item per root cause: ten instances behind one open group are one finding with ten resources.

## 12. Cloud cost

<!-- diagram: engineering/cost-analysis -->
```mermaid
%% Purpose: which figures are AWS's and which are OpsX's arithmetic. They are never added together.
flowchart LR
  cap["Daily request budget<br/>default 20, taken before each call"]
  subgraph awsn["AWS's numbers"]
    ce["Cost Explorer<br/>days, 13 months, by service"]
    bu["Budgets"]
    cr["Credits<br/>GetCredits"]
    fc["Forecast"]
  end
  subgraph opsxn["OpsX's analysis, labelled"]
    ch["Month against month"]
    pay["Payable range<br/>with its assumptions"]
    al["Cost per customer<br/>one tag key; the rest stays shared"]
    why["Possible reasons for an increase<br/>from changes OpsX saw"]
  end
  na["Not read: unavailable,<br/>never estimated"]
  cap --> ce
  ce --> ch & al & why
  fc & cr --> pay
  bu --> opsxn
  cr -.-> na
```

<sub>Source: [cost-analysis.mmd](../diagrams/engineering/cost-analysis.mmd) · [SVG](../diagrams/engineering/cost-analysis.svg)</sub>
<!-- /diagram -->

Cost, credits left, budget left and the payable amount are four different numbers with four sources. Cost per customer uses **one** tag key: grouping by two would count the same cost twice.

## 13. What this can't tell

- Whether a detection rule is correct.
- Whether a device produced logs that never left it. Splunk sees only what arrives.
- Event categories inside one log type (event ids, subtypes).
- Retention in practice: the setting is watched, not whether old data exists.
