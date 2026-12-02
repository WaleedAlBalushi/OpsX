<div align="center">

# OpsX

### SOC Engineering Operational Assurance

**For every customer and every managed service: are we delivering what we promised, and what evidence proves it?**

Self-hosted · Read-only · Evidence-first · Built for SOC engineers

</div>

---

Every 5 minutes, OpsX proves that each customer still has the security visibility they pay for.
When they don't, it says **what broke, why, who is affected and what to do next**, and shows the evidence.

OpsX is an **inspector**, not a SIEM. It reads each customer's Splunk with a read-only account, compares what it
sees with what was promised, and reports the difference with proof.

## Contents

1. [The problem](#1-the-problem)
2. [What OpsX does](#2-what-opsx-does)
3. [How it works](#3-how-it-works)
4. [A problem, from start to verified recovery](#4-a-problem-from-start-to-verified-recovery)
5. [What OpsX checks](#5-what-opsx-checks)
6. [The platform, page by page](#6-the-platform-page-by-page)
7. [Rules OpsX never breaks](#7-rules-opsx-never-breaks)
8. [Architecture](#8-architecture)
9. [Security](#9-security)
10. [Run it](#10-run-it)
11. [Prove it: the lab](#11-prove-it-the-lab)
12. [Roadmap](#12-roadmap)
13. [Glossary](#13-glossary)
14. [Documentation map](#14-documentation-map)

---

## 1. The problem

A SOC engineer starts the day by logging into each customer's Splunk, one by one:

> Is data still arriving? Is the licence fine? Is the disk filling up? Are there errors?

After one to two hours, they have a feeling that "everything looks fine". Meanwhile:

| What happens today | What it costs |
|---|---|
| A customer's firewall stops sending logs on **Tuesday**. Nobody notices until **Friday**. | Three days of blind detections while the SOC believes it is protecting the customer. |
| A customer asks: *"Did you receive my firewall logs on the 12th?"* | About an hour of manual searching to answer. |
| "Data stopped": the engineer checks forwarder, network, queues, `splunkd.log`, licence and timestamps one by one. | Hours per problem, and the result depends on who is on shift. |
| Something is marked "fixed" because it looked fine once. | It breaks again, and nobody can prove when it really recovered. |
| Monthly reports are screenshots and copy-paste. | Effort with no real proof behind it. |

**OpsX replaces that manual round with a continuous, evidence-based one.**

## 2. What OpsX does

```mermaid
flowchart LR
    subgraph Customers["Customer environments"]
        S1[("Customer A<br/>Splunk")]
        S2[("Customer B<br/>Splunk")]
        S3[("Shared<br/>Splunk")]
    end

    subgraph OpsX["OpsX"]
        direction TB
        P["Promise<br/>packages and approved expectations"]
        E["Evidence<br/>read every 5 minutes"]
        V["Verdict<br/>condition + evidence + explanation"]
        P --> V
        E --> V
    end

    S1 -- "read-only" --> E
    S2 -- "read-only" --> E
    S3 -- "read-only" --> E

    V --> ENG["SOC engineers<br/>one screen for all customers"]
    V --> SL["Slack<br/>opened and recovered messages"]
    V --> RP["Reports<br/>daily proof of delivery"]
```

| Service | What it means for the SOC |
|---|---|
| **Continuous assurance** | Every customer, every expectation, checked every 5 minutes. |
| **Silent-source detection** | A host, index or log type that goes quiet is caught within its own learned threshold. |
| **Visibility gaps** | Data that still arrives but is not right: far too little, late, wrong timestamps, parsing errors, or a lost forwarder. |
| **Licence and ingestion control** | Daily usage per customer against the contracted allowance, explained by log type and host. |
| **Infrastructure health** | Splunk servers: CPU, memory, disk, queues and Splunk's own internal errors. |
| **Automatic investigation** | A playbook walks the data path and writes the probable cause before an engineer opens the issue. |
| **Verified recovery** | Nothing is "fixed" until 3 healthy checks in a row prove it. |
| **Change approval** | Requested, previewed, approved or rejected, all audited. |
| **Daily reports** | What was delivered to a customer on a given day, and the evidence. |
| **Built-in lab** | Break things on purpose and prove OpsX reacts correctly. |

### What OpsX is not

- **Not a SIEM.** It does not collect or store customer security events; it reads Splunk to check the service.
- **Not a ticketing tool.** Issues exist to explain and prove, not to replace your ITSM.
- **Not an auto-fix engine.** OpsX never changes a customer system.
- **Not cloud SaaS.** It is self-hosted and organisation-neutral.

## 3. How it works

OpsX runs one loop, forever: **Learn → Approve → Watch → Explain → Verify**.

```mermaid
flowchart LR
    L["1. LEARN<br/>Discovery every 6 h<br/>indexes, hosts, log types,<br/>normal volume, delay,<br/>forwarders, licence"]
    A["2. APPROVE<br/>OpsX proposes expectations<br/>a person approves them<br/>= the baseline"]
    W["3. WATCH<br/>Checks every 5 min<br/>baseline vs live evidence"]
    X["4. EXPLAIN<br/>Issue + playbook<br/>probable cause, harm,<br/>next step"]
    R["5. VERIFY<br/>3 healthy checks in a row<br/>closes the issue"]

    L --> A --> W
    W -- "not Healthy" --> X --> R
    R -- "recovered" --> W
    W -- "Healthy" --> W
    L -. "new facts become new proposals" .-> A
```

### 1. Learn: discovery

OpsX connects to each customer's Splunk and studies it: which indexes exist, which hosts and log types send data,
how much arrives in each hour of a normal day, how late it usually is, which forwarders connect, how long data is
kept, and how much licence is used. Everything it learns is stored as a **discovered fact**.

### 2. Approve: the baseline

From those facts OpsX **proposes** expectations, for example:

- *"Host `fw01` must send at least every 15 minutes."*
- *"Index `opsx_aster` must receive at least 50 % of its normal volume for that hour."*
- *"Daily ingestion must stay under 500 MiB."*

A person reviews and approves them, one by one or with **Approve all**. The approved set is the **baseline**: the
written promise for that customer. It is versioned: a change keeps the old version and needs a reason.

```mermaid
flowchart LR
    F["Discovered fact"] --> P["Proposed"]
    P -- "approve" --> AP["Approved v1"]
    P -- "ignore" --> IG["Ignored"]
    AP -- "edit with a reason" --> AP2["Approved v2"]
    AP2 -. "history kept" .-> SUP["v1 superseded"]
```

### 3. Watch: checks

A background worker compares every approved expectation with live evidence. Each result gives **two separate
answers**:

| Condition: *is the promise met?* | Evidence: *can we trust the answer?* |
|---|---|
| **Healthy**, **Degraded**, **Broken**, **Unknown** | **fresh**, **stale**, **empty**, **integration failed**, **not configured** |

A result older than 15 minutes becomes **Unknown**. Missing data is a **gap**, never zero and never Healthy.

### 4. Explain: issues and playbooks

When a check is not Healthy, OpsX opens an **issue** and immediately runs the matching **playbook**: an automatic
investigation that checks each step of the data path and records the exact query behind each finding.

### 5. Verify: recovery

An issue closes only after **3 healthy checks in a row**. "Acknowledged" is not "recovered".

## 4. A problem, from start to verified recovery

A real example: a customer's firewall stops sending logs.

```mermaid
sequenceDiagram
    autonumber
    participant FW as Customer firewall
    participant SP as Customer Splunk
    participant WK as OpsX worker
    participant DB as OpsX database
    participant SL as Slack
    participant EN as SOC engineer

    FW--xSP: Logs stop arriving
    WK->>SP: Check every 5 min: last event per host (read-only)
    SP-->>WK: fw01 last seen 22 min ago, threshold 15 min
    WK->>DB: Result: Broken, evidence fresh
    WK->>DB: Open issue "fw01 silent"
    WK->>SP: Playbook: forwarder? queues? licence? splunkd.log around the start?
    SP-->>WK: Forwarder connection lost at 09:41, Splunk healthy
    WK->>DB: Probable cause, harm, next step
    WK->>SL: Issue opened: what, who, why, link
    EN->>DB: Opens "Why?": cause, checks done, evidence
    EN->>FW: Fixes the forwarder (outside OpsX)
    FW->>SP: Logs resume
    WK->>SP: Healthy check 1, 2, 3
    WK->>DB: Issue closed: verified recovery
    WK->>SL: Issue resolved
```

### Issue life cycle

```mermaid
stateDiagram-v2
    [*] --> Open: check not Healthy
    Open --> Acknowledged: engineer takes it
    Open --> Recovering: healthy check
    Acknowledged --> Recovering: healthy check
    Recovering --> Open: not Healthy again
    Recovering --> Recovering: healthy, fewer than 3 in a row
    Recovering --> Closed: 3 healthy checks in a row
    Closed --> [*]
    note right of Closed
        Verified recovery.
        Changing an expectation never closes an issue:
        the issue moves to the new version.
    end note
```

### What a playbook investigates

The **data pipeline** playbook follows the data from the source to search, and reports where it breaks:

```mermaid
flowchart LR
    SRC["Source<br/>is the host still<br/>producing events?"] --> FWD["Forwarder<br/>is it still<br/>connected?"]
    FWD --> Q["Splunk queues<br/>blocked?<br/>dropped events?"]
    Q --> IDX["Indexing<br/>late? wrong time?<br/>parsing warnings?"]
    IDX --> LIC["Licence<br/>over the allowance?"]
    LIC --> DSK["Disk<br/>enough free space<br/>for search?"]
    DSK --> LOG["splunkd.log<br/>errors ±30 min<br/>around the start"]
    LOG --> C["Probable cause<br/>+ ruled-out causes<br/>+ next step"]
```

| Playbook | Runs when |
|---|---|
| Source silent | A host, index or log type stopped sending |
| Data pipeline | Volume too low, data late or mis-timed, forwarder lost |
| Over allowance | Daily ingestion is over the contracted limit |
| Splunk unhealthy | The Splunk server itself has a problem |
| Cannot read | OpsX lost access to the customer's Splunk |

## 5. What OpsX checks

| Check | Area | The promise | Healthy → Degraded → Broken |
|---|---|---|---|
| **Index / host / log type silence** | Telemetry | New events at least every *N* minutes | Within *N* min → over *N* min, or nothing in 24 h |
| **Volume** | Telemetry | Last full hour ≥ *N* % of the normal for that hour (median of previous days) | ≥ *N* % → below *N* % → below *N*/2 % |
| **Quality** | Telemetry | Data indexed on time, correct timestamps, parsed cleanly | On time → late, future or very old timestamps, or parsing warnings → far too late |
| **Forwarder** | Telemetry | The forwarder connects at least every *N* minutes | Connected → not seen for *N* min |
| **Ingestion allowance** | Service | Daily usage under the approved MiB (customer's own midnight) | < 80 % → ≥ 80 % → ≥ 100 % |
| **Retention** | Service | Data kept at least the contracted number of days | Change detection |
| **Splunk health** | Infrastructure | Server resources, disk and Splunk's own health are fine | Read every 5 minutes |

Learned values (for example, normal volume) need at least 3 days of history; until then the check says it is still
learning instead of Healthy. Full rules: [docs/ASSURANCE_CHECKS.md](docs/ASSURANCE_CHECKS.md).

## 6. The platform, page by page

Every page answers **one question**. A customer picker in the top bar switches every page between one customer
and **All customers**. `Ctrl+K` searches customers, hosts, issues and pages.

```mermaid
flowchart TB
    subgraph WS["OPERATIONS"]
        H["Overview"]
        I["Issues & Investigations"]
        C["Customers"]
    end
    subgraph AA["ASSURANCE"]
        T["Telemetry<br/>sources, volume, ingestion, delivery, coverage"]
        IN["SIEM & Infrastructure<br/>environments, performance, diagnostics, searches, topology"]
    end
    subgraph ACT["EVIDENCE"]
        RE["Reports<br/>reports, KPIs"]
    end
    subgraph SET["CONFIGURATION"]
        CO["Setup<br/>connections, baselines, notifications, lab, admin"]
    end
    WS --> AA --> ACT
    SET -. "feeds" .-> WS
```

### Work

| Page | The question it answers | What you see |
|---|---|---|
| **Overview** | *What needs attention now, and what can't OpsX verify?* | One overall state, a few key numbers, "Needs you now", last 1 / 7 / 30 days. The 5-minute morning round. |
| **Issues · Action queue** | *What needs me now?* | Open problems only, worst first. Everything else stays quiet. |
| **Issues · Situations** | *Which problems share one cause, and who is handling them?* | Related issues handled as one: acknowledge, assign, notes, confirmed cause. |
| **Issue · Why?** | *Why is this not Healthy, what did OpsX already check, and what next?* | The investigation step by step with its queries, history and live volume charts, a cause → harm map, the timeline, the next step. |
| **Customers** | *Which customer needs me, and where do I go next?* | Portfolio cards with Service, Telemetry and Infrastructure state; filters: needs attention, on promise, setting up. |
| **Customer page** | *What is happening in this customer's environment?* | Three summary boxes and the tabs **Assurance profile** (the promise as a chain: Customer → Package → Components → Evidence → Results → Situation → Recovery), **Topology**, **Baseline** and **Settings**. |

### Assurance

| Page | The question it answers | What you see |
|---|---|---|
| **Monitoring coverage** | *What can OpsX prove right now?* | Six monitoring states, then every check with its evidence. Missing coverage stays visible. |
| **Reports** | *What can we prove to a customer?* | Service, daily and host reports, reporting gaps for 7 or 30 days, change evidence packs, and KPIs as a tab. |
| **Telemetry · Sources** | *Is every expected source sending?* | Every index, host and log type with last seen and allowed delay; **visibility gaps** (volume, quality, forwarder); new checks waiting for approval. |
| **Telemetry · Ingestion & licence** | *Is each customer inside their approved daily volume?* | All customers on one screen, closest to the limit first. Per customer: today against the allowance, a 7 / 30-day chart (click a day for its hours), **what makes up today's usage**, and the limit editor with history. |
| **Telemetry · SIEM health** | *Can our SIEMs receive, index and search, apart from any one customer?* | The Splunk platform itself. |
| **Infrastructure · Servers** | *Are the servers that carry customer data healthy?* | CPU, memory, disk and Splunk health over 6 h / 24 h / 7 d; **Server why?** shows which process or customer index uses the resource. |
| **Infrastructure · Splunk logs** | *What went wrong inside this Splunk, without the noise?* | `splunkd.log` grouped into patterns, known noise folded, only new or rising errors counted, the real lines on click. |
| **Infrastructure · Dependency map** | *Who depends on what, and how do we know?* | Customers → indexes → Splunk servers; only links backed by evidence. |

### Act

| Page | The question it answers |
|---|---|
| **Playbooks** | *When something breaks, what does OpsX check, and what did it find?* Includes a dry run. |
| **Change Approval** | *Is this change approved, and what proves it went well?* Request → preview → approve / reject / request changes → done. |
| **Reports** | *What did we deliver to this customer on this day, and what proves it?* |

### Setup

| Page | The question it answers |
|---|---|
| **Connections · Onboarding & doctor** | *Is this customer ready to go live, and which connection needs fixing?* The Connection Doctor tests reach, TLS, sign-in and permissions step by step. |
| **Connections · Integrations** | *What can OpsX read, and with which permission?* |
| **Connections · Notifications** | *Who gets told what?* (Slack) |
| **Connections · Manage** | Add, edit or remove a Splunk connection. |
| **Lab & Scenarios** | *Does OpsX react correctly when we break things on purpose?* |
| **Admin** | Users and roles, the audit log, and OpsX's own platform health. |

## 7. Rules OpsX never breaks

```text
NO DATA            ≠  HEALTHY            a missing value is a gap, never 0
OLD RESULT         ≠  CURRENT RESULT     older than 15 minutes = Unknown
CONNECTOR FAILED   ≠  HOST DOWN          "cannot read" is its own finding
ACKNOWLEDGED       ≠  RECOVERED          only 3 fresh healthy checks close an issue
NEW EXPECTATION    ≠  PROBLEM SOLVED     an open issue moves to the new version
HYPOTHESIS         ≠  PROVEN CAUSE       a guess is labelled as a guess
UNKNOWN            NEVER HIDES           a known Broken result
```

1. **Real data only.** Nothing is invented; parts that are not integrated show "not configured" with the next step.
2. **No changes to customer systems.** Monitoring is strictly read-only. Workflow Studio may run diagnostic and
   internal operations with limits and audit; external changes are disabled (ADR-0009).
3. **Explain, don't just colour.** Every result says what happened, what it can harm and what to do next, and
   names the query or source behind each number.
4. **Summary first, details on demand.** Noise is folded away, never deleted.
5. **No AI verdicts.** Health is decided by explicit, explainable rules.

## 8. Architecture

```mermaid
flowchart LR
    U(["Browser"]) --> WEB

    subgraph OPSX["OpsX: Docker Compose, one server"]
        WEB["web<br/>React 19 + Vite<br/>served on :5180"]
        API["api<br/>NestJS<br/>REST /api"]
        WRK["worker<br/>checks every 5 min<br/>discovery every 6 h<br/>playbooks"]
        DB[("PostgreSQL 17<br/>system of record")]
        MIG["migrate<br/>schema on start"]
        WEB --> API
        API --> DB
        WRK --> DB
        MIG --> DB
    end

    WRK -- "HTTPS REST, read-only token,<br/>pinned certificate" --> SPL[("Customer Splunk<br/>management port")]
    API -- "Connection Doctor,<br/>logs and licence views" --> SPL
    WRK -- "webhook" --> SLK["Slack"]
```

### Data model

```mermaid
erDiagram
    CUSTOMER ||--o{ CONNECTION : "monitored through"
    CUSTOMER }o--o{ SERVICE_PACKAGE : "is sold"
    CONNECTION ||--o{ DISCOVERED_FACT : "discovery finds"
    DISCOVERED_FACT ||--o{ BASELINE_ITEM : "proposes"
    CUSTOMER ||--o{ BASELINE_ITEM : "is promised"
    BASELINE_ITEM ||--o{ ASSURANCE_RESULT : "checked every 5 min"
    BASELINE_ITEM ||--o{ ISSUE : "opens when not Healthy"
    ISSUE ||--o{ ISSUE_NOTE : "worked on"
    CUSTOMER ||--o{ CHANGE_REQUEST : "changes approved"
```

| Part | Technology |
|---|---|
| Web | React 19, TypeScript, Vite, React Router |
| API and worker | Node.js 22, NestJS, TypeScript (same image, two processes) |
| Database | PostgreSQL 17 with versioned SQL migrations |
| Integration | Splunk REST API (oneshot searches), read-only |
| Notifications | Slack incoming webhooks |
| Packaging | Docker Compose, managed by `cli/opsxctl` |

```text
server/   NestJS API and worker: assurance (checks, discovery, playbooks), connectors (Splunk), auth, security
web/      React app: pages, shared UI kit (kit.tsx), styles
deploy/   docker-compose.yml and the end-to-end smoke test
cli/      opsxctl: init, start, stop, restart, status, logs, doctor, backup, url
docs/     roadmap, UI guide, check rules, decisions, runbooks, progress notes
```

## 9. Security

| Area | How |
|---|---|
| Access to customer systems | Read-only Splunk token; OpsX sends no write or remote commands |
| Transport | TLS with the Splunk certificate fingerprint pinned per connection |
| Stored secrets | AES-256-GCM with a master key kept outside the database |
| Sign-in | Passwords hashed with scrypt; multi-factor (TOTP) enrolment required |
| Roles | Viewer, Engineer, SOC Lead, Admin |
| Accountability | Every change is written to the audit log |
| Exposure | Bound to `127.0.0.1` by default; reach it through an SSH tunnel or a private network. Do not expose it publicly. |

Anything that would change a customer system (server commands, applying limits to Splunk) is **not built** until
it has a security design and an explicit decision.

## 10. Run it

Requirements: Linux or WSL2, Docker with Compose, OpenSSL, curl.

```bash
git clone <this repository> OpsX && cd OpsX
cli/opsxctl init     # creates deploy/.env (mode 600) 
cli/opsxctl start    # builds and starts db, migrate, api, worker, web; waits until healthy
cli/opsxctl url      # prints the address (default http://127.0.0.1:5180)
```

1. Open the address through localhost (or a tunnel) and create the first admin: name, username, password. From another
   address, use the link from `cli/opsxctl setup-link`.
2. **Connections → Onboarding & doctor:** add a customer's Splunk with a read-only token; the doctor checks it.
3. After the first **discovery**, approve the proposed expectations in **Telemetry** or the customer's **Baseline** tab.
4. Within 5 minutes, **Home** shows the first verdicts.

| Task | Command |
|---|---|
| Health check | `cli/opsxctl doctor` |
| Logs | `cli/opsxctl logs api` (or `db`, `migrate`, `worker`, `web`) |
| Update | `git pull && cli/opsxctl start` |
| Backup | `cli/opsxctl backup` → `deploy/backups/` |
| End-to-end test | `bash deploy/smoke-test.sh` (throwaway stack, removed afterwards) |

> Keep `deploy/.env` safe. It holds the database password and the **master key**; without that key, stored
> connection secrets cannot be decrypted. Store a copy outside the server.

Details: [docs/runbooks/run-opsx.md](docs/runbooks/run-opsx.md).

## 11. Prove it: the lab

The fastest way to understand OpsX is to **break something and watch it react**. Open **Lab & Scenarios**, start
a scenario, and follow it in **Issues**:

| Scenario | OpsX must… |
|---|---|
| One source stops sending | Mark that source Broken and explain the silence |
| The whole feed stops | Mark the index Broken |
| Ingestion goes over the allowance | Show the overage and what makes it up |
| OpsX loses access to the customer's Splunk | Say Unknown with failed evidence, never Broken |
| A source sends much less than usual | Flag the drop against the normal for that hour |
| Events arrive with the wrong time | Detect the offset and explain it, for example a time-zone error |
| A forwarder stops connecting | Mark the forwarder Broken |
| Splunk runs low on disk | Mark the server Degraded or Broken before searches stop |

Each run records whether OpsX detected the problem as expected.

## 12. Roadmap

```mermaid
flowchart LR
    M1["M1 Evidence<br/>visibility gaps,<br/>data-pipeline analysis<br/>DONE"]
    M2["M2 Situations<br/>correlation and<br/>probable root cause<br/>DONE"]
    M21["M2.1 Reporting levels<br/>Late / Not reporting<br/>DONE"]
    M4["M4 Delivery check<br/>+ Assurance KPIs<br/>DONE"]
    D["Design polish<br/>verdict, numbers, evidence<br/>IN PROGRESS"]
    M3["M3 Forecasts + shift brief<br/>PARKED"]
    M5["M5 Packages drive setup<br/>PARKED"]
    M6["M6 HTTPS, email approval,<br/>read-only server commands<br/>PARKED"]
    M1 --> M2 --> M21 --> M4 --> D
    D -.-> M3
    D -.-> M5
    D -.-> M6
```

The living plan, goals and decisions: [docs/ROADMAP.md](docs/ROADMAP.md).

## 13. Glossary

| Term | Meaning |
|---|---|
| **Package** | The managed service sold to a customer: what was promised. |
| **Expectation** | One measurable promise, such as "fw01 sends at least every 15 minutes". |
| **Baseline** | All approved expectations for a customer, versioned. |
| **Discovered fact** | Something OpsX learned from the customer's Splunk; the source of proposals. |
| **Condition** | Is the promise met: Healthy, Degraded, Broken or Unknown. |
| **Evidence** | Can the answer be trusted: fresh, stale, empty, integration failed or not configured. |
| **Issue** | An expectation that is not Healthy, with its explanation and history. |
| **Situation** | Several issues that share one cause, handled together. |
| **Playbook** | The automatic investigation that runs when an issue opens. |
| **Visibility gap** | Data still arrives but not as it should: too little, late, mis-timed or unparsed. |
| **Verified recovery** | An issue closes only after 3 healthy checks in a row. |

## 14. Documentation map

| If you are… | Read |
|---|---|
| Anyone, first | This README, then [docs/ROADMAP.md](docs/ROADMAP.md) (vision, goals, status) |
| A SOC engineer | [docs/ASSURANCE_CHECKS.md](docs/ASSURANCE_CHECKS.md) (what each check means) |
| Running OpsX | [docs/runbooks/run-opsx.md](docs/runbooks/run-opsx.md) |
| Building pages | [docs/UI_GUIDE.md](docs/UI_GUIDE.md) |
| Contributing, or an AI coding agent | [AGENTS.md](AGENTS.md), [docs/CODE_MAP.md](docs/CODE_MAP.md) |
| Following what shipped | [docs/progress/](docs/progress/) |

| Setting up a Splunk connection | [docs/runbooks/splunk-setup.md](docs/runbooks/splunk-setup.md) |
| Why the architecture is what it is | [docs/decisions/](docs/decisions/) |

The v1 prototype is not in the tree; it is kept in git tag `v1-prototype`.

---

<div align="center">

**OpsX**: every promise checked, every verdict proven.

</div>
