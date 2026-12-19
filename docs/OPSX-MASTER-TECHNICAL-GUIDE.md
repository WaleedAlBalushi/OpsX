# OpsX Master Technical Guide

The whole project in one document: why it exists, how it is built, how it decides, how it is secured, and how to run, maintain and extend it. Release 3.2.0, 14 December 2026.

You can read it from start to end without opening anything else. Every chapter links to the detailed guide and to the code.

## Contents

1. [Introduction](#1-introduction)
2. [The engineering problems](#2-the-engineering-problems)
3. [Principles](#3-principles)
4. [System architecture](#4-system-architecture)
5. [Technologies and design decisions](#5-technologies-and-design-decisions)
6. [Repository](#6-repository)
7. [Backend](#7-backend)
8. [Frontend](#8-frontend)
9. [Database](#9-database)
10. [API](#10-api)
11. [How data flows](#11-how-data-flows)
12. [Engineering mechanisms](#12-engineering-mechanisms)
13. [Splunk](#13-splunk)
14. [AWS](#14-aws)
15. [Reaching servers](#15-reaching-servers)
16. [Connecting an environment](#16-connecting-an-environment)
17. [Automation](#17-automation)
18. [Changes and operations](#18-changes-and-operations)
19. [Evidence and reporting](#19-evidence-and-reporting)
20. [Backup and recovery](#20-backup-and-recovery)
21. [Security](#21-security)
22. [Deployment and operation](#22-deployment-and-operation)
23. [Testing](#23-testing)
24. [Operational workflows, end to end](#24-operational-workflows-end-to-end)
25. [Limitations](#25-limitations)
26. [Maintenance](#26-maintenance)
27. [Extending OpsX](#27-extending-opsx)
28. [Glossary](#28-glossary)

---

## 1. Introduction

A Security Operations Center (SOC) watches the systems of many customers. Each customer sends logs to a Splunk server; detections run on those logs. The SOC promises: *your logs arrive, your detections run, your systems are watched.*

**OpsX checks that promise.** For every customer and every managed service it answers one question: *are we delivering what we promised, and what evidence proves it?*

It does six things in a loop:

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

<sub>Source: [monitoring-lifecycle.mmd](diagrams/engineering/monitoring-lifecycle.mmd) · [SVG](diagrams/engineering/monitoring-lifecycle.svg)</sub>
<!-- /diagram -->

| Step | In short |
|---|---|
| Learn | Read what each customer's systems look like: indexes, hosts, log types, rhythm, volume, servers, cloud resources |
| Approve | Propose what to expect. A person decides. The approved set is the *baseline* |
| Watch | Compare baseline and reality every one to five minutes |
| Explain | When they differ: a problem, an automatic investigation, a probable cause |
| Fix | By a person, or as an operation OpsX runs after approval |
| Verify | Only fresh evidence closes a problem |

Everything else supports this loop: searching, reading configuration, AWS inventory, backups, change history and reports.

**Who uses it.** Engineers investigate and request. SOC leads approve. Admins connect and set up. Viewers (managers, auditors) read. Customers receive reports; they don't sign in.

**What it isn't.** Not a SIEM: it reads Splunk and stores no customer events, except the bounded result of a search someone runs. Not a ticket system. Not a tool that repairs by itself. Not a cloud service: it runs on one server of your own.

**State of the project.** A complete product, built and used in a lab with simulated customers. Not yet used in production; [chapter 25](#25-limitations) says exactly what is missing.

More: [product/README.md](product/README.md).

## 2. The engineering problems

| Problem | Why it is hard | How OpsX answers |
|---|---|---|
| **Silence looks like peace.** A source that stops sending raises no alarm by itself | Splunk shows what arrives, not what should | An approved rhythm for each index, host and log type |
| **Partial silence hides.** The firewall still sends system logs, but traffic logs stopped | The host looks alive | One expectation per host *and* log type |
| **Every source has its own rhythm.** A firewall sends each second, a backup once a night | One threshold for all is either noisy or blind | Learned from 14 days, classified, then approved by a person |
| **One cause, many alarms.** A lost forwarder silences twenty hosts | Engineers read twenty alarms | Grouped by time and path into one situation with a probable cause |
| **"No data" has many meanings** | The source, the forwarder, Splunk, the licence, or the checker itself may be broken | Two answers: condition and evidence quality. *Can't read* is never *broken* |
| **"It looks fine again"** | Once isn't proof | Three healthy checks in a row, then the silent period is searched again |
| **Proof for a customer** takes an hour and is a screenshot | It can't be checked later | A signed document that anyone can verify |
| **Tools that can read everywhere are dangerous** | One stolen server opens all | A separate credential and a fixed program per purpose |
| **Changes without a trace** | Nobody can say what helped or harmed | One path for changes, with preview, approval, read-back and history |
| **Backups nobody tried** | They fail when needed | Read back and compared, readable without OpsX |

## 3. Principles

These rules shaped every part. They aren't settings.

1. **No data is never Healthy.** A missing value is a gap, not a zero.
2. **A failed integration is never a customer outage.**
3. **Condition and evidence quality are two answers.**
4. **A cause is a hypothesis until a person confirms it.**
5. **Acknowledged isn't recovered; accepted isn't succeeded.** Only what was seen counts.
6. **No AI decides health.** Rules are code with tests.
7. **Discovery never decides what is expected.** A person does.
8. **Reading is read-only.** Anything that changes a system is an operation with approval.
9. **Nobody approves their own request.**
10. **No invented data,** in the product or in a report.

---

## 4. System architecture

### 4.1 The whole platform

[![Master architecture](diagrams/architecture/opsx-master-architecture.svg)](diagrams/architecture/opsx-master-architecture.svg)

<sub>Open the picture for full size. Source: [opsx-master-architecture.mmd](diagrams/architecture/opsx-master-architecture.mmd)</sub>

How to read it: thin lines carry information, thick lines carry commands that can change something, dashed lines are keys and trust. Red marks the only parts that can change infrastructure.

| Layer | Holds |
|---|---|
| 1 People | Four roles, and the owner of the recovery key, who stays outside OpsX on purpose |
| 2 Web app | One page per question, one workspace per resource |
| 3 API | Every request passes one guard; every write is recorded |
| 4 Processes | Four background processes with one job each |
| 5 State | One PostgreSQL database; secrets sealed with a key that isn't in it |
| 6 Adapters | The only code that speaks to other systems |
| 7 Customer environments | Splunk, servers and the fixed programs on them |
| 8 AWS | Read APIs, change roles, the backup bucket |

### 4.2 One installation

<!-- diagram: architecture/containers -->
```mermaid
%% Purpose: the containers of one installation, what each runs, and which volumes hold state.
flowchart TB
  browser(["Browser<br/>or opsxctl"])
  subgraph host["One server · docker compose project opsx-v2"]
    web["web<br/>nginx 1.27, built React app<br/>127.0.0.1:5180 → 8080"]
    api["api<br/>dist/main.js, port 3100<br/>REST API under /api"]
    worker["worker<br/>dist/worker.js<br/>checks, situations, discovery"]
    runner["workflow-runner<br/>dist/workflow-runner.js<br/>1 CPU, 512 MB"]
    collector["aws-collector<br/>dist/aws-collector.js<br/>0.5 CPU, 384 MB"]
    operator["operator<br/>dist/operator.js<br/>0.5 CPU, 256 MB"]
    migrate["migrate<br/>runs once, then exits"]
    db[("db<br/>PostgreSQL 17<br/>127.0.0.1:5440 → 5432")]
    vdb[("volume db_data<br/>all state")]
    vrec[("volume recovery_store<br/>older packages, work files")]
    env["deploy/.env<br/>mode 600: database password,<br/>master key, setup token"]
  end
  browser -->|"HTTP"| web
  web -->|"/api proxied"| api
  api & worker & runner & collector & operator -->|"SQL"| db
  migrate -->|"applies server/migrations/*.sql"| db
  db --- vdb
  api & worker --- vrec
  env -.->|"environment variables"| api
  classDef change fill:#fdeceb,stroke:#b42318,color:#131c2e
  classDef once fill:#f5f7fb,stroke:#8f9bb3,stroke-dasharray:4 3
  class operator change
  class migrate once
```

<sub>Source: [containers.mmd](diagrams/architecture/containers.mmd) · [SVG](diagrams/architecture/containers.svg)</sub>
<!-- /diagram -->

OpsX is a Docker Compose project with two images. `opsx-server` runs as the API, four background processes and the migration; `opsx-web` is nginx with the built app.

**Why five processes?** Because they fail and slow down differently. AWS reads can take minutes; a check must run every minute. A workflow written by an engineer may be heavy; it gets one CPU and 512 MB, and monitoring doesn't notice. The operator holds the right to change things, so it is kept apart and small.

<!-- diagram: backend/processes -->
```mermaid
%% Purpose: why the backend is five processes: each can stop or be slow without the others noticing.
flowchart LR
  q[("PostgreSQL<br/>rows are the queue")]
  api["api<br/>writes requests"]
  worker["worker<br/>loop, one round at a time"]
  coll["aws-collector<br/>claims due reads"]
  run["workflow-runner<br/>claims queued runs"]
  op["operator<br/>claims approved operations<br/>and connection steps"]
  api -->|"operations, workflow_runs, recovery_jobs, aws_refresh_requests, enrollments"| q
  q --> worker
  q --> coll
  q --> run
  q --> op
  worker -->|"results, issues, situations"| q
  coll -->|"resources, coverage, cost"| q
  run -->|"steps, findings"| q
  op -->|"steps, read-back, outcome"| q
  note1["If it stops: pages say results are old"]
  note2["If it stops: AWS pages say the collector isn't running"]
  note3["If it stops: nothing changes anywhere;<br/>an interrupted operation is only read back"]
  worker -.- note1
  coll -.- note2
  op -.- note3
  classDef n fill:#fff8e6,stroke:#e0b54a
  class note1,note2,note3 n
```

<sub>Source: [processes.mmd](diagrams/backend/processes.mmd) · [SVG](diagrams/backend/processes.svg)</sub>
<!-- /diagram -->

They never call each other. A row in the database is the message: `operations.status = 'queued'`, `workflow_runs.status = 'queued'`, `recovery_jobs.state = 'approved'`. A process claims a row with `FOR UPDATE SKIP LOCKED`, writes a heartbeat, and after a restart finds its work again.

### 4.3 Who talks to whom

<!-- diagram: architecture/service-communication -->
```mermaid
%% Purpose: which process opens which connection, with protocol. Only the operator holds rights to change anything.
flowchart LR
  subgraph procs["OpsX processes"]
    api["api<br/>answers people"]
    worker["worker<br/>decides health"]
    collector["aws-collector<br/>reads AWS"]
    runner["workflow-runner<br/>runs workflows"]
    operator["operator<br/>changes infrastructure"]
  end
  db[("PostgreSQL<br/>the only meeting point")]
  splunk[("Splunk REST")]
  agents["Agents on servers<br/>one fixed program each"]
  awsread["AWS read APIs"]
  awswrite["AWS write APIs"]
  s3[("S3")]
  mail["Mail server"]
  api & worker & collector & runner & operator <-->|"SQL"| db
  api -->|"live views, searches"| splunk
  worker -->|"checks, discovery"| splunk
  runner -->|"workflow searches"| splunk
  api -->|"files, configuration, status"| agents
  runner -->|"allowed commands"| agents
  operator ==>|"service control, config apply"| agents
  worker -->|"backup jobs"| agents
  collector -->|"Describe, List, Get"| awsread
  operator ==>|"change role, after approval"| awswrite
  api & worker -->|"restic, STS sessions"| s3
  worker & api -->|"SMTP, Graph, Gmail"| mail
  classDef change fill:#fdeceb,stroke:#b42318,color:#131c2e
  class operator,awswrite change
```

<sub>Source: [service-communication.mmd](diagrams/architecture/service-communication.mmd) · [SVG](diagrams/architecture/service-communication.svg)</sub>
<!-- /diagram -->

### 4.4 Trust boundaries

<!-- diagram: architecture/trust-boundaries -->
```mermaid
%% Purpose: where trust changes, and the control at each crossing.
flowchart TB
  subgraph b1["Boundary 1 · the person's browser"]
    br["Browser<br/>HttpOnly cookie, no token in scripts"]
  end
  subgraph b2["Boundary 2 · the OpsX server"]
    guard["Global guard<br/>deny by default, CSRF header, role, customer scope"]
    app["API and processes"]
    sealed[("Database<br/>secrets sealed")]
    key["Master key<br/>deploy/.env, not in the database"]
  end
  subgraph b3["Boundary 3 · a customer's server"]
    fixed["Fixed program<br/>checks paths, hides secrets, drops rights"]
    data["Files, Splunk, data"]
  end
  subgraph b4["Boundary 4 · AWS"]
    read["Monitoring role<br/>Describe, List, Get"]
    change["Change role<br/>catalogued actions, one tier"]
    bucket[("Backup bucket<br/>ciphertext only")]
  end
  subgraph b5["Boundary 5 · offline"]
    recovery["Recovery key owner<br/>the only private key"]
  end
  br -->|"session, X-OpsX-Request: 1"| guard --> app
  app --> sealed
  key -.-> app
  app -->|"one verb, one argument"| fixed --> data
  app -->|"instance role or AssumeRole"| read
  app -->|"operator only, after approval"| change
  data -->|"encrypted on the server"| bucket
  recovery -.->|"opens the escrowed passwords"| bucket
```

<sub>Source: [trust-boundaries.mmd](diagrams/architecture/trust-boundaries.mmd) · [SVG](diagrams/architecture/trust-boundaries.svg)</sub>
<!-- /diagram -->

There are five. At each one, the side that holds the data enforces the rule. The browser isn't trusted: the API checks everything again. OpsX isn't trusted by a customer's server either: the program there checks paths and removes secrets before anything leaves.

More: [architecture/README.md](architecture/README.md).

## 5. Technologies and design decisions

| Choice | Instead of | Why |
|---|---|---|
| TypeScript for web, API and processes | Several languages | One language, shared types and habits |
| NestJS on Node 22 | A lighter framework | Guards, decorators and interceptors make "deny by default" and "record every write" one place each |
| PostgreSQL for data **and** queues | A message broker | One thing to run and back up; a change and its message are one transaction |
| Plain SQL | An ORM | The queries are the logic; a reviewer can read them |
| React with Vite, Tailwind, Radix | Server pages | Dense, live pages; accessible base components |
| Rules, not machine learning | Anomaly detection | "Why?" must have an answer that is the same tomorrow |
| Fixed programs on servers | A general agent or SSH shell | The damage a stolen OpsX can do is bounded by what those programs can do |
| AWS SSM where possible | Opening port 22 | No open port, identity by IAM |
| Restic and age | An own backup format | Known, audited tools; a backup opens without OpsX |
| Docker Compose on one server | Kubernetes | Self-hosted by a small team |
| Hash chain and signatures | "Trust the log" | Evidence must survive doubt |

Two earlier attempts taught something. The **prototype** proved the idea on historical data. A **second foundation** with Temporal and another API framework was started and stopped: rebuilding proven integrations would have cost more than it gave. Both are in [archive tags](HISTORY.md#archive).

All decisions with their reasons: [decisions/README.md](decisions/README.md).

## 6. Repository

```text
OpsX/
├── cli/opsxctl           install, start, update, health, backup
├── deploy/
│   ├── docker-compose.yml
│   ├── connect/          the one connection command (Python)
│   ├── splunk-control/   program for a Splunk service
│   ├── splunk-config/    reader and apply step for configuration
│   ├── server-files/     file reader
│   ├── recovery/         recovery agent
│   ├── aws/              IAM policy, backup storage stack
│   └── smoke-test.sh     a whole throwaway installation
├── docs/                 this documentation, diagrams, generators
├── server/
│   ├── migrations/       82 SQL files, only added to
│   ├── src/              22 module folders
│   └── test/fixtures/
├── test/fixtures/        invented data for throwaway installations
└── web/src/
    ├── app/              shell, navigation, design system, pages, reports
    ├── components/ui/    base components
    ├── pages/, console/  first-generation parts still embedded
    └── topology/         maps
```

The programs in `deploy/` are copied into the server package by `deploy/splunk-control/bundle.sh`, because the API hands them out as install commands and its image contains only `server/`. A test fails when a copy is old.

Which files belong to a task: [CODE_MAP.md](CODE_MAP.md).

---

## 7. Backend

### 7.1 Modules

<!-- diagram: architecture/module-dependencies -->
```mermaid
%% Purpose: which server modules build on which. Arrows point at what a module needs.
flowchart TB
  subgraph edge["Edge"]
    auth["auth<br/>guard, sessions, scope"]
    rec["change-recorder<br/>audit of every write"]
  end
  subgraph features["Features"]
    assurance["assurance"]
    aws["aws"]
    operations["operations"]
    workflows["workflows"]
    onboarding["onboarding"]
    recovery["recovery"]
    search["search-studio"]
    config["splunk-config"]
    files["server-files"]
    activity["activity"]
  end
  subgraph reach["Reaching systems"]
    connectors["connectors<br/>Splunk, HTTP"]
    execution["execution<br/>SSH, SSM, allow-list"]
    awsclient["aws/client<br/>credentials, errors"]
  end
  subgraph base["Foundation"]
    db["db, config, validate"]
    sec["security<br/>secretbox, password, signing"]
    audit["audit"]
  end
  assurance --> connectors
  search --> connectors
  workflows --> connectors & execution
  config & files & recovery --> execution
  operations --> execution & awsclient
  aws --> awsclient
  recovery --> awsclient
  onboarding --> execution & awsclient & recovery & config
  execution --> awsclient
  search & config --> operations
  aws --> assurance
  activity --> aws
  edge --> features
  connectors & execution & awsclient --> sec
  features --> audit
  features --> db
```

<sub>Source: [module-dependencies.mmd](diagrams/architecture/module-dependencies.mmd) · [SVG](diagrams/architecture/module-dependencies.svg)</sub>
<!-- /diagram -->

| Module | Does | Key files |
|---|---|---|
| `auth`, `admin` | Sign-in, sessions, guard, roles, customer scope | `guard.ts`, `credentials.ts`, `customer-scope.ts` |
| `security` | Sealing, password hashing, signing | `secretbox.ts`, `password.ts`, `proof-signing.ts` |
| `assurance` | Everything about health: baselines, checks, problems, situations, playbooks, delivery, reports | `checks.ts`, `runner.ts`, `situations.ts`, `playbooks.ts` |
| `connectors` | HTTP with limits and pinning; every Splunk read | `http.ts`, `splunk-reads.ts` |
| `aws` | Discovery, exposure, cost, topology | `discovery.ts`, `collectors/`, `exposure.ts`, `finance.ts` |
| `execution` | SSH, SSM, allowed commands, HTTP packages | `adapters.ts`, `commands.ts`, `http-api.ts` |
| `operations` | The only code that changes infrastructure | `catalog.ts`, `policy.ts`, `run.ts` |
| `onboarding` | Add connection, disconnect | `session.ts`, `runner.ts`, `aws-kit.ts` |
| `recovery` | Discovery of servers, backups, schedules, verification | `planner.ts`, `jobs.ts`, `backup.ts` |
| `search-studio`, `splunk-config`, `server-files` | Searching, configuration, files | `studio.ts`, `protocol.ts`, `channel.ts` |
| `workflows` | Graph, engine, nodes, approvals | `engine.ts`, `graph.ts`, `nodes/` |
| `activity` | Activity log, change history | `ingest.ts` |

**The pattern in every module:** a pure file decides, another file does the input and output. `checks.ts` gets numbers and returns an answer; `runner.ts` reads Splunk and stores it. So the 917 server unit tests run without a database, and a rule can be read without the plumbing.

### 7.2 A request

<!-- diagram: backend/request-lifecycle -->
```mermaid
%% Purpose: what happens to one request, and where it can be refused.
sequenceDiagram
  autonumber
  actor U as Browser
  participant N as nginx (web)
  participant G as AuthGuard
  participant R as ChangeRecorder
  participant H as Controller
  participant D as PostgreSQL
  U->>N: POST /api/… with cookie and X-OpsX-Request: 1
  N->>G: proxied
  alt write without the header
    G-->>U: 403 Missing request header
  end
  G->>D: session by SHA-256 of the cookie, then the user
  alt no session, expired or disabled
    G-->>U: 401 Sign in required
  else temporary password, wrong role, or customer not in scope
    G-->>U: 403 with the reason
  end
  G->>R: request with user, role, customer scope
  R->>H: handler runs
  H->>H: validate.ts checks every field
  H->>D: change and audit entry
  H-->>R: result or error
  R->>D: writes a generic audit entry only if the handler wrote none
  R-->>U: JSON, and X-OpsX-Change with the audit id
```

<sub>Source: [request-lifecycle.mmd](diagrams/backend/request-lifecycle.mmd) · [SVG](diagrams/backend/request-lifecycle.svg)</sub>
<!-- /diagram -->

[main.ts](../server/src/main.ts) registers the controllers, one global guard and one global interceptor. The guard denies everything that isn't explicitly allowed. The interceptor, the [change recorder](../server/src/change-recorder.ts), makes sure no write goes unrecorded, even if a handler forgets, even if it fails.

### 7.3 The worker

<!-- diagram: backend/worker-cycle -->
```mermaid
%% Purpose: the worker's loop: what runs each round and how often. One failing job never stops the others. The heartbeat is not in the round: it runs every 30 s on its own timer (heartbeat.ts).
flowchart TB
  start(["Round starts<br/>30 s after the last one ended"])
  subgraph every["Every round"]
    hb["expired sessions"]
    sit["situations: correlate, notify"]
  end
  subgraph fast["About every minute"]
    sil["silence checks<br/>Critical and High sources"]
    chg["change verification"]
    act["activity log copy"]
  end
  subgraph five["Every 5 minutes"]
    chk["all other checks"]
    awsc["AWS conditions"]
    health["Splunk health, resources,<br/>forwarders, scheduler"]
    blind["blind periods searched again"]
  end
  subgraph slow["Slower"]
    disc["discovery, every 6 h<br/>skips a Splunk that isn't answering"]
    daily["daily: retention, monthly KPIs"]
  end
  rec["recovery tick, every 10 s:<br/>jobs, schedules, upkeep"]
  done(["worker_cycles row:<br/>duration and failed jobs"])
  start --> hb --> chk --> sil --> awsc --> health --> sit --> disc --> blind --> daily --> chg --> act --> rec --> done
  done -.-> start
```

<sub>Source: [worker-cycle.mmd](diagrams/backend/worker-cycle.mmd) · [SVG](diagrams/backend/worker-cycle.svg)</sub>
<!-- /diagram -->

A single loop, not a scheduler library: jobs run in order, then the loop waits 30 seconds. That order matters: checks first, then grouping, so a notification always sees the newest state. Each job catches its own errors.

Two details keep one customer from harming others. After a failed read of a Splunk, its checks are skipped for 10 minutes instead of waiting for a timeout each time. And searches are shared: one search per index answers for all its hosts and log types.

### 7.4 Failures

| Kind | Treatment |
|---|---|
| Can't reach or read a system | Typed failure with a fix; the check is Unknown |
| AWS refuses | The cause is named only if AWS's message names it; coverage shows the missing action |
| A write to infrastructure gets no answer | Never repeated blindly: read back, else *unknown* |
| A process stops half-way | Claimed rows are found again: operations are only read back, workflows continue, backups are asked for at the agent |
| A bug | 500 without internals; the log has the details |

More: [backend/README.md](backend/README.md), every file: [module-reference.md](backend/module-reference.md).

## 8. Frontend

### 8.1 Structure

<!-- diagram: frontend/structure -->
```mermaid
%% Purpose: the layers of the web app and which may use which.
flowchart TB
  main["main.tsx<br/>routes, sign-in gate"]
  shell["app/AppShell.tsx<br/>sidebar, header, context bar"]
  nav["app/nav.ts<br/>the one navigation registry"]
  pages["app/pages/*<br/>one file per workspace"]
  kit["Design system: page, workspace, status,<br/>table, matrix, charts, panel"]
  old["pages/*, console/*<br/>first-generation parts still embedded"]
  report["app/report/*<br/>reads a page into a document"]
  state["State: auth, scope, portfolio,<br/>problems-context"]
  api["api.ts<br/>fetch, errors, change note"]
  ui["components/ui<br/>Radix base components"]
  main --> shell --> pages
  nav --> shell & main
  pages --> kit --> ui
  pages --> old
  pages --> state --> api
  report --> pages
  shell --> report
```

<sub>Source: [structure.mmd](diagrams/frontend/structure.mmd) · [SVG](diagrams/frontend/structure.svg)</sub>
<!-- /diagram -->

[nav.ts](../web/src/app/nav.ts) is the single registry: sidebar, tabs, breadcrumbs, search and old addresses come from it, and a test fails if a route has no home.

### 8.2 Navigation

<!-- diagram: frontend/navigation-map -->
```mermaid
%% Purpose: the navigation registry (web/src/app/nav.ts) on one landscape page: OpsX, its nine sections in sidebar order with the question each answers, and under each section its pages in registry order (address, then its tabs). ° not in the sidebar: opened from a tab row, search or a link. Roles in brackets; leads = SOC lead and admin.
flowchart TB
  opsx["OpsX<br/>Sections in sidebar order, each with its pages below (name, address, tabs)<br/>° not in the sidebar: opened from a tab row, search or a link · leads = SOC lead and admin"]:::root

  home["Home<br/>What needs me now,<br/>across every customer?"]:::section
  cust["Customers<br/>What did we promise<br/>each customer, and<br/>is it delivered?"]:::section
  search["Search<br/>What does the data say,<br/>in one or many Splunks?"]:::section
  prob["Problems<br/>What is wrong across<br/>the fleet, why, and<br/>is it fixed?"]:::section
  infra["Infrastructure<br/>What runs in the cloud,<br/>how is it connected,<br/>and can we recover it?"]:::section
  chg["Changes<br/>What changed, who did it,<br/>and did it work?"]:::section
  auto["Automation<br/>What runs by itself,<br/>and did it work?"]:::section
  rep["Reports<br/>What can we prove<br/>for a period?"]:::section
  set["Settings<br/>Connections, people<br/>and the platform itself"]:::section

  h1["Shift board<br/>/"]

  c1["Customers<br/>/customers"]
  c2["Servers °<br/>/servers"]
  c3["Splunk °<br/>/splunk<br/>Environments<br/>Server performance<br/>Scheduled searches<br/>Forwarders"]
  c4["Telemetry °<br/>/telemetry<br/>Overview · Blind spots<br/>Volume & quality"]
  c5["Ingestion & licence °<br/>/ingestion<br/>All customers<br/>Capacity warnings"]
  c6["Baselines °<br/>/connections/baselines"]

  q1["Search studio<br/>/splunk/search<br/>Search · Library · Macros<br/>Runs · Access"]

  p1["Queue<br/>/issues"]
  p2["Situations & maintenance<br/>/issues/situations"]
  p3["AWS problems °<br/>/aws/investigate"]

  i1["Cloud<br/>/aws<br/>Overview · Resources<br/>Security · Cost · Accounts"]
  i2["Fleet map<br/>/topology<br/>Fleet · Architecture<br/>Telemetry flow · Impact<br/>Dependencies · AWS network"]
  i3["Recovery & Portability<br/>/recovery"]

  g1["Change history<br/>/changes"]
  g2["Change requests °<br/>/changes/requests<br/>filter: Waiting for a decision<br/>Scheduled · Decided"]
  g3["Operations queue °<br/>/aws/operations"]

  a1["Workflows<br/>/workflows<br/>Workflows · Runs & approvals"]

  r1["Reports<br/>/reports"]

  s1["Add connection<br/>/connect · not viewers"]
  s2["Connections<br/>/connections<br/>Onboarding & doctor<br/>Manage · Notifications<br/>Integrations"]
  s3["Integrations & access<br/>/settings/access"]
  s4["Automation access<br/>/workflows/servers<br/>Servers & access<br/>Allowed commands<br/>API integrations"]
  s5["Automatic investigations<br/>/settings/playbooks"]
  s6["Splunk configuration access °<br/>/splunk/config/access"]
  s7["Server file access °<br/>/servers/files/access"]
  s8["Users & roles<br/>/admin/users · admin"]
  s9["Email sign-in<br/>/admin/email · admin"]
  s10["Audit log<br/>/admin/audit · leads"]
  s11["Platform health<br/>/admin/platform · leads"]
  s12["Lab & scenarios<br/>/lab"]
  s13["My account °<br/>/account"]

  opsx --> home & cust & search & prob & infra & chg & auto & rep & set
  home --- h1
  cust --- c1 --- c2 --- c3 --- c4 --- c5 --- c6
  search --- q1
  prob --- p1 --- p2 --- p3
  infra --- i1 --- i2 --- i3
  chg --- g1 --- g2 --- g3
  auto --- a1
  rep --- r1
  set --- s1 --- s2 --- s3 --- s4 --- s5 --- s6 --- s7
  set --- s8 --- s9 --- s10 --- s11 --- s12 --- s13

  classDef root fill:#0b7a75,stroke:#0b7a75,color:#ffffff
  classDef section fill:#e6f3f2,stroke:#0b7a75
```

<sub>Source: [navigation-map.mmd](diagrams/frontend/navigation-map.mmd) · [SVG](diagrams/frontend/navigation-map.svg)</sub>
<!-- /diagram -->

**One home per thing.** A server of Aster Finance has one address, inside Aster's workspace, whichever way you came. Pages across customers summarise and compare; detail lives with the customer.

<!-- diagram: frontend/global-vs-customer -->
```mermaid
%% Purpose: why the same thing never has two pages: global views summarize, the customer's workspace holds the detail.
flowchart LR
  subgraph g["Across all customers"]
    g1["Servers"]
    g2["Splunk"]
    g3["Telemetry"]
    g4["Ingestion & licence"]
    g5["Baselines"]
    g6["Problems, Change history, Recovery<br/>filtered by customer"]
  end
  pick["A row names its customer"]
  subgraph one["That customer's workspace"]
    c1["environment/server/:rid"]
    c2["environment/splunk/:rid"]
    c3["telemetry"]
    c4["telemetry?mode=ingestion"]
    c5["telemetry?mode=baselines"]
  end
  sh["Shared, internal and unassigned<br/>/servers/:id, /splunk/:id"]
  back["Back to … keeps where you came from"]
  g1 & g2 & g3 & g4 & g5 --> pick
  pick --> c1 & c2 & c3 & c4 & c5
  pick -.->|"no single customer"| sh
  one --> back --> g
```

<sub>Source: [global-vs-customer.mmd](diagrams/frontend/global-vs-customer.mmd) · [SVG](diagrams/frontend/global-vs-customer.svg)</sub>
<!-- /diagram -->

### 8.3 Data and state

<!-- diagram: frontend/data-flow -->
```mermaid
%% Purpose: how data reaches a page, and the states every page must have.
sequenceDiagram
  autonumber
  participant P as Page
  participant L as useLoad
  participant A as api.ts
  participant S as API
  P->>L: load function and its dependencies
  L-->>P: loading: skeleton, same size as the content
  L->>A: api.get
  A->>S: fetch, cookie sent by the browser
  alt 200
    S-->>A: JSON
    A-->>P: data: or empty, stale or not connected, each said in words
  else 401
    A-->>P: back to sign-in, the address is remembered
  else other error
    A-->>P: the API's own sentence, with Retry
  end
  P->>A: write: adds X-OpsX-Request: 1
  S-->>A: X-OpsX-Change: audit id
  A-->>P: note: recorded, Send to manager
```

<sub>Source: [data-flow.mmd](diagrams/frontend/data-flow.mmd) · [SVG](diagrams/frontend/data-flow.svg)</sub>
<!-- /diagram -->

There is no global store. A page loads what it needs with `useLoad`; customer, time window, filters and open panels live in the address, so a link shows what you saw.

**Every page has six states,** in words: loading, empty, stale, not connected, error, and data. "Stale" counts as Unknown.

### 8.4 Design system

One shape per state (● ▲ ◆ ○), so colour is never the only sign. **One selected look** for the sidebar, tabs, filters, time windows and picked rows: a flat teal tint and a 2 px line that slide together to the new choice. One curve and a few durations for motion; nothing waits for an animation; a keyboard choice doesn't move; *reduced motion* is respected. **The logo is the name**, its drawn X is the favicon ([brand.tsx](../web/src/app/brand.tsx)). Charts draw a missing value as a gap. The rules: [design-language.md](frontend/design-language.md).

### 8.5 Reports from any page

`app/report/` reads the open page into a document of plain parts (text, figures, tables, chart data, whole maps), lays it out on A4 and exports PDF, PNG, CSV and a signed file. Because it reads what the page was given, a report can't hold more than its author may see.

More: [frontend/README.md](frontend/README.md), every address: [route-reference.md](frontend/route-reference.md).

## 9. Database

122 tables, 2 views, 252 foreign keys, 82 migrations. The core of it:

<!-- diagram: database/assurance -->
```mermaid
%% Generated by docs/tools/database.mjs from the live schema. Assurance: facts, baselines, results.
erDiagram
  baseline_items ||--o{ assurance_results : "baseline_item_id"
  customers ||--o{ assurance_results : "customer_id"
  customers ||--o{ baseline_items : "customer_id"
  users |o--o{ baseline_items : "decided_by"
  discovered_facts |o--o{ baseline_items : "fact_id"
  connections |o--o{ delivery_checks : "connection_id"
  users |o--o{ delivery_checks : "created_by"
  customers ||--o{ delivery_checks : "customer_id"
  connections ||--o{ discovered_facts : "connection_id"
  connections ||--o{ discovery_runs : "connection_id"
  customers |o--o{ kpi_snapshots : "customer_id"
  customers |o--o{ lab_runs : "customer_id"
  users |o--o{ lab_runs : "started_by"
  connections ||--o{ volume_hours : "connection_id"
  assurance_results {
    uuid id PK
    uuid baseline_item_id FK
    uuid customer_id FK
    check_condition condition
    evidence_state evidence
    text explanation
    timestamptz evaluated_at
  }
  baseline_items {
    uuid id PK
    uuid customer_id FK
    text kind
    text subject
    numeric expected_value
    baseline_provenance provenance
    uuid fact_id FK
    baseline_status status
    integer version
    uuid decided_by FK
    text sensitivity
  }
  delivery_checks {
    uuid id PK
    integer number
    uuid customer_id FK
    uuid connection_id FK
    text kind
    text subject
    text fingerprint
    uuid created_by FK
    text signature
  }
  discovered_facts {
    uuid id PK
    uuid connection_id FK
    text kind
    text subject
    jsonb value
    timestamptz observed_at
  }
  discovery_runs {
    uuid id PK
    uuid connection_id FK
    text status
  }
  kpi_snapshots {
    uuid id PK
    uuid customer_id FK
  }
  lab_runs {
    uuid id PK
    uuid customer_id FK
    uuid started_by FK
  }
  volume_hours {
    uuid connection_id PK, FK
    text index_name PK
    timestamptz hour PK
  }
  worker_cycles {
    bigint id PK
  }
  worker_heartbeat {
    text worker_id PK
  }
```

<sub>Source: [assurance.mmd](diagrams/database/assurance.mmd) · [SVG](diagrams/database/assurance.svg)</sub>
<!-- /diagram -->

| Idea | How |
|---|---|
| A baseline has versions | `baseline_items`: an approved row is never edited. Partial unique indexes allow one approved and one proposed version per expectation |
| Results are facts in time | `assurance_results`: condition, evidence, expected, actual, sentence, when |
| A problem has one identity | `issues.key`; it stays one row while it lasts |
| What must never be wrong is in the database | Triggers: audit log append-only, activity log append-only, no approval by the requester |
| Secrets are apart | `secrets` holds ciphertext; other tables hold its id |
| A customer's rows carry the customer | `customer_id` with a foreign key |

<!-- diagram: database/data-lifecycle -->
```mermaid
%% Purpose: how long each kind of record lives, and what ends it.
flowchart LR
  subgraph short["Days to weeks"]
    a["Sessions: 8 h"]
    b["Search results: 7 days"]
    c["AWS metrics: 14 days"]
    d["Check results: 30 days"]
  end
  subgraph mid["Months"]
    e["CloudTrail events,<br/>workflow runs: 90 days"]
    f["AWS changes: 180 days"]
    g["Activity log: 365 days"]
    h["Change requests:<br/>as set in OpsX"]
  end
  subgraph long["Until someone deletes it"]
    i["Baselines and their versions"]
    j["Problems, situations, evidence"]
    k["Audit log"]
    l["Delivery proofs, reports"]
    m["Monthly figures"]
  end
  job["Daily jobs<br/>worker, collector, runner"]
  job --> short
  job --> mid
```

<sub>Source: [data-lifecycle.mmd](diagrams/database/data-lifecycle.mmd) · [SVG](diagrams/database/data-lifecycle.svg)</sub>
<!-- /diagram -->

Migrations run in name order, each in its own transaction, and only add. That is what makes going back to an older version possible.

More: [database/README.md](database/README.md), every column: [schema-reference.md](database/schema-reference.md).

## 10. API

433 routes under `/api`, used by the web app, `opsxctl` and scripts alike. Reads are `GET`. Writes need the header `X-OpsX-Request: 1`: a browser can't send a custom header to another site without asking first, and OpsX never agrees, so another site can't act in your name.

```bash
curl -c jar -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' \
  -d '{"username":"ada","password":"<password>"}' http://127.0.0.1:5180/api/auth/login
curl -b jar http://127.0.0.1:5180/api/situations
```

Errors are one sentence a person can act on. The answer to a write names its audit entry in `X-OpsX-Change`.

More: [api/README.md](api/README.md), every route with inputs, answer, errors and caller: [reference.md](api/reference.md), [openapi.json](api/openapi.json).

---

## 11. How data flows

<!-- diagram: architecture/end-to-end-data-flow -->
```mermaid
%% Purpose: how a fact becomes a decision, and a decision becomes proof.
flowchart TB
  subgraph collect["1 · Read"]
    spl["Splunk searches<br/>and REST"]
    awsr["AWS reads"]
    ag["Agents: files, status,<br/>inventory"]
  end
  subgraph keep["2 · Normalize and store"]
    facts[("discovered_facts")]
    ares[("aws_resources,<br/>links, changes, coverage")]
    inv[("recovery inventory")]
  end
  subgraph decide["3 · Decide, with rules only"]
    base["Approved baseline"]
    checks["Checks<br/>condition + evidence"]
    results[("assurance_results")]
  end
  subgraph explain["4 · Explain"]
    issue["Problem"]
    sit["Situation<br/>probable cause"]
    play["Automatic investigation"]
  end
  subgraph act["5 · Act and verify"]
    op["Operation or change<br/>approved by a person"]
    ver["Fresh evidence<br/>verifies recovery"]
  end
  subgraph prove["6 · Prove"]
    log[("activity log<br/>hash chain")]
    rep["Reports and proofs<br/>signed"]
  end
  spl --> facts --> base --> checks
  spl --> checks --> results --> issue --> sit
  issue --> play --> sit
  awsr --> ares --> checks
  ag --> inv
  sit --> op --> ver --> results
  op & issue --> log --> rep
  results --> rep
```

<sub>Source: [end-to-end-data-flow.mmd](diagrams/architecture/end-to-end-data-flow.mmd) · [SVG](diagrams/architecture/end-to-end-data-flow.svg)</sub>
<!-- /diagram -->

Take one number, "fw01 last sent at 09:41:07", and follow it:

1. The **worker** runs `| tstats max(_time) … where index="network" by host sourcetype` through the Splunk connector. The certificate fingerprint must match, or the token isn't sent.
2. The connector turns Splunk's fields into OpsX's own: index, host, log type, last event. Vendor names stop here.
3. **evaluateSilence** compares 09:41:07 with the approved limit of 10 minutes. Silence counts in whole minutes, rounded down, and up to the limit is allowed: until 09:52:06 (10 min 59 s) fw01 is still within it. From 09:52:07 the answer is *Broken*, evidence *fresh*, "No new events from host fw01 in network for 11 min — more than the 10 min allowed."
4. The result is a row in `assurance_results`. **trackIssue** opens a problem.
5. The matching **playbook** asks Splunk more: do other hosts of the index still send? Is Splunk healthy? What did it log around 09:41?
6. **correlate** puts the problem into a situation with the lost forwarder that started two minutes earlier, and names the forwarder as probable cause.
7. One **email** goes to the leads.
8. The activity log copies what people did about it, each row chained to the last.
9. Three healthy checks later the problem closes. Ten minutes after that, OpsX searches the silent period again and records how much arrived late and how much never.
10. The monthly report counts those minutes.

## 12. Engineering mechanisms

### 12.1 Baselines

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

<sub>Source: [baseline-lifecycle.mmd](diagrams/engineering/baseline-lifecycle.mmd) · [SVG](diagrams/engineering/baseline-lifecycle.svg)</sub>
<!-- /diagram -->

What a system does today isn't what a customer was promised. So discovery only *proposes*. A person approves, and each change is a new version with a reason. An ignored proposal comes back only if its value changes.

### 12.2 Is a source reporting?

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

<sub>Source: [source-failure-detection.mmd](diagrams/engineering/source-failure-detection.mmd) · [SVG](diagrams/engineering/source-failure-detection.svg)</sub>
<!-- /diagram -->

| Level | Not reporting after |
|---|---|
| Critical (firewall, EDR, proxy) | 10 min |
| High (Windows and Linux security, identity, VPN, mail) | 30 min |
| Standard | 2 h |
| Low (daily exports) | 24 h |

**Late** = max(5 minutes, 2 × the 95th percentile of the source's own gaps). It shows on screen and notifies nobody.

The level is never lowered by itself. If a source's normal pauses don't fit, OpsX asks a person for an exception. A normal pause is one seen at least three times in 24 hours; one long silence is an outage, not a rhythm.

### 12.3 Host and log type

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

<sub>Source: [telemetry-analysis.mmd](diagrams/engineering/telemetry-analysis.mmd) · [SVG](diagrams/engineering/telemetry-analysis.svg)</sub>
<!-- /diagram -->

The last branch matters most: for **event-driven** logs, such as threat alerts, silence proves nothing. OpsX refuses to set a limit and shows the pair as *seen, not expected*.

*Simulated example:* `pan-fw-01` sends `pan:traffic` every second (steady, Critical), `pan:threat` now and then (event-driven), `pan:system` hourly (regular). When traffic stops, the host is Degraded: it still sends, but not what matters. When all its security log types are gone it is Broken, even if system logs still arrive.

### 12.4 When one goes missing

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

<sub>Source: [missing-log-investigation.mmd](diagrams/engineering/missing-log-investigation.mmd) · [SVG](diagrams/engineering/missing-log-investigation.svg)</sub>
<!-- /diagram -->

### 12.5 Volume, quality, delay

- **Volume:** last full hour ÷ median of the same hour on up to 7 earlier days. Below 50% Degraded, below 25% Broken. At least 3 days of history, at least 30 events an hour. Every read stores all the hours it returned (8 days back), so hours missed while OpsX was off are filled in. An hour Splunk answered for without events is **zero**; an hour nobody measured is a **gap**, with its reason: OpsX wasn't running, or Splunk didn't answer.
- **Quality:** the delay between event and index time, events from the future or over a day old, and Splunk's own parsing warnings, over the last hour.

### 12.6 Delivery proof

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

<sub>Source: [delivery-check.mmd](diagrams/engineering/delivery-check.mmd) · [SVG](diagrams/engineering/delivery-check.svg)</sub>
<!-- /diagram -->

What is older than the index keeps is *not verifiable*. It is never counted as zero, and never as delivered.

### 12.7 Ingestion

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

<sub>Source: [ingestion-analysis.mmd](diagrams/engineering/ingestion-analysis.mmd) · [SVG](diagrams/engineering/ingestion-analysis.svg)</sub>
<!-- /diagram -->

The customer's allowance (contract), the licence (Splunk) and index allowances are three limits and stay apart. If one part can't be read, the total is Unknown: a partial sum would look safely low.

### 12.8 Scheduled searches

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

<sub>Source: [scheduled-search-monitoring.mmd](diagrams/engineering/scheduled-search-monitoring.mmd) · [SVG](diagrams/engineering/scheduled-search-monitoring.svg)</sub>
<!-- /diagram -->

### 12.9 From alarms to a cause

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

<sub>Source: [problem-correlation.mmd](diagrams/engineering/problem-correlation.mmd) · [SVG](diagrams/engineering/problem-correlation.svg)</sub>
<!-- /diagram -->

Two problems belong together only if they started within 30 minutes **and** sit on the same path. The highest broken link is the probable cause: OpsX's own access, then the Splunk server, the forwarder, the source, then volume and quality. *Can't read* is never linked with *broken*. A person may split or merge, and the worker respects it.

### 12.10 Investigation and recovery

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

<sub>Source: [investigation.mmd](diagrams/engineering/investigation.mmd) · [SVG](diagrams/engineering/investigation.svg)</sub>
<!-- /diagram -->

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

<sub>Source: [problem-lifecycle.mmd](diagrams/engineering/problem-lifecycle.mmd) · [SVG](diagrams/engineering/problem-lifecycle.svg)</sub>
<!-- /diagram -->

### 12.11 Blind spots

OpsX lists what it can't vouch for: proposals nobody decided, checks without a result, sources nobody looked at, times its own worker didn't run, evidence its role can't read. A monitoring tool that hides its gaps is one more blind spot.

More: [engineering/README.md](engineering/README.md), every threshold: [assurance-checks.md](engineering/assurance-checks.md).

---

## 13. Splunk

<!-- diagram: integrations/splunk -->
```mermaid
%% Purpose: every way OpsX touches a Splunk, with its own credential and limit.
flowchart LR
  subgraph opsx["OpsX"]
    reads["Checks and discovery"]
    studio["Search Studio"]
    macro["Macro changes<br/>operation"]
    cfg["Configuration and files"]
    ctl["Service control<br/>operation"]
  end
  subgraph rest["Splunk REST 8089"]
    ro["opsx_reader token<br/>search, list_health, license_read"]
    mt["Macro token, optional<br/>admin_all_objects"]
  end
  subgraph srv["The Splunk server"]
    conf["opsx-splunkconf<br/>as the Splunk user, read-only"]
    app["opsx-splunkconf-apply<br/>local .conf only"]
    wrap["opsx-splunkctl<br/>status, start, stop, restart, logs"]
  end
  reads & studio --> ro
  macro ==>|"after approval"| mt
  cfg --> conf
  cfg ==>|"after approval"| app
  ctl ==>|"after approval"| wrap
  ro --> idx[("Indexes, _internal,<br/>_introspection")]
```

<sub>Source: [splunk.mmd](diagrams/integrations/splunk.mmd) · [SVG](diagrams/integrations/splunk.svg)</sub>
<!-- /diagram -->

**Reading** uses the token of `opsx_reader`, a role with `search`, `list_health` and `license_read`. The certificate is pinned. Where port 8089 isn't open, OpsX forwards to it inside the server's own SSH connection.

**Why `tstats`?** It reads index metadata instead of raw events: a check costs the customer's Splunk almost nothing. **Why Splunk's own logs?** Licence use, queues, scheduler and errors are in `_internal`, so OpsX needs no shell to know them.

**Search Studio** runs a person's SPL on one or many Splunks:

<!-- diagram: integrations/splunk-search-execution -->
```mermaid
%% Purpose: what a person's search goes through before and while it runs.
sequenceDiagram
  autonumber
  actor E as Engineer
  participant A as Search Studio API
  participant S as Splunk
  participant D as Database
  E->>A: SPL, parameters, window, Splunks (at most 10)
  A->>A: each {{parameter}} checked and quoted
  A->>S: read this Splunk's own macros
  A->>A: expand macros (depth 10), then check every command
  alt a command isn't on the allow-list, or too heavy for the role
    A-->>E: refused, with the command named
  end
  A->>D: spl_runs row per Splunk (at most 2 running each)
  A->>S: asynchronous job: 120 s, 5,000 rows
  loop every 1.5 s
    A->>S: job state
  end
  S-->>A: results
  A->>D: rows up to 1 MB, kept 7 days, SPL hash
  A-->>E: one result per Splunk, never mixed
```

<sub>Source: [splunk-search-execution.mmd](diagrams/integrations/splunk-search-execution.mmd) · [SVG](diagrams/integrations/splunk-search-execution.svg)</sub>
<!-- /diagram -->

Safety is an allow-list: a command that isn't known to be harmless is refused. Macros are expanded by OpsX first, so what is checked is exactly what runs.

**Configuration** is read by a program that runs as the Splunk user and masks secrets on the server; effective settings come from `btool`, meanings from that Splunk's own `.spec` files.

<!-- diagram: integrations/configuration-access -->
```mermaid
%% Purpose: reading a Splunk configuration file safely, then changing it only with approval.
sequenceDiagram
  autonumber
  actor E as Engineer
  participant A as OpsX API
  participant R as Reader on the server
  participant O as Operator
  participant P as Apply step on the server
  E->>A: open etc/apps/x/local/inputs.conf
  A->>A: path rules, role on this Splunk
  A->>R: read (as the Splunk user)
  R->>R: real path inside the allowed folders? secrets masked
  R-->>A: content, SHA-256
  A-->>E: file, effective settings from btool, meaning from .spec
  opt a change, where editing is switched on
    E->>A: draft, refused if it holds a secret
    A->>A: lint, diff, risk, approval
    O->>P: stage, then apply if the SHA-256 is still the approved one
    P->>P: backup, atomic write, btool check
    O->>R: read back and compare
    O-->>E: succeeded, failed or unknown
  end
```

<sub>Source: [configuration-access.mmd](diagrams/integrations/configuration-access.mmd) · [SVG](diagrams/integrations/configuration-access.svg)</sub>
<!-- /diagram -->

**Service control** (start, stop, restart) and changes to macros or configuration are operations: [chapter 18](#18-changes-and-operations).

**Diagnostics** turn thousands of `splunkd.log` lines into patterns:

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

<sub>Source: [splunk-diagnostics.mmd](diagrams/engineering/splunk-diagnostics.mmd) · [SVG](diagrams/engineering/splunk-diagnostics.svg)</sub>
<!-- /diagram -->

More: [integrations/splunk.md](integrations/splunk.md).

## 14. AWS

### 14.1 Reading

<!-- diagram: integrations/aws-discovery -->
```mermaid
%% Purpose: how AWS resources are read and kept true.
flowchart TB
  plan["Scheduler: which collector is due,<br/>per account and Region"]
  run["Collector: Describe, List, Get metadata<br/>pages limited"]
  r{"Answer?"}
  full["Complete listing"]
  part["Partial listing"]
  fail["Denied, throttled, not enabled"]
  store["Upsert resources and links;<br/>compare with the last read by hash"]
  gone["Absent from a complete listing:<br/>marked gone, removed after 30 days"]
  cov["Coverage row: what is known,<br/>what isn't, which permission is missing"]
  trail["CloudTrail, every 5 min:<br/>asks for an early read of what changed"]
  first["The first read is the baseline:<br/>it records no change"]
  plan --> run --> r
  r -->|"all pages"| full --> store --> gone
  r -->|"some"| part --> store
  r -->|"none"| fail --> cov
  store --> cov
  trail -.-> plan
  store -.- first
```

<sub>Source: [aws-discovery.mmd](diagrams/integrations/aws-discovery.mmd) · [SVG](diagrams/integrations/aws-discovery.svg)</sub>
<!-- /diagram -->

One collector per service family declares its actions, interval and result. The engine handles paging, storage, links, changes and coverage. **Coverage** is the honest part: for each collector and Region it says what is known, and which permission is missing.

### 14.2 Trust

<!-- diagram: integrations/aws-iam-trust -->
```mermaid
%% Purpose: the roles the connection command creates and who may assume each.
flowchart LR
  inst["OpsX server's<br/>instance role"]
  subgraph acc["Connected account · CloudFormation stacks"]
    mon["Monitoring role<br/>read-only, generated from the collectors"]
    bill["Billing role<br/>Cost Explorer, Budgets"]
    chg["Change role per tier<br/>routine, modify, build"]
    dep["Deploy role<br/>used by CloudFormation only"]
    ssm["SSM documents OpsX-*<br/>fixed content"]
  end
  subgraph bk["Backup account · stack OpsX-Backup-Storage"]
    w["Writer: one application's folder,<br/>no delete"]
    r["Reader: one application's folder"]
    m["Maintainer: init, prune, check"]
  end
  inst -->|"AssumeRole + external id"| mon & bill
  inst ==>|"operator only"| chg
  chg -->|"iam:PassRole"| dep
  mon -->|"SendCommand on tagged instances"| ssm
  inst -->|"AssumeRole + customer and server tags"| w & r
  inst -->|"AssumeRole"| m
```

<sub>Source: [aws-iam-trust.mmd](diagrams/integrations/aws-iam-trust.mmd) · [SVG](diagrams/integrations/aws-iam-trust.svg)</sub>
<!-- /diagram -->

OpsX holds no access keys. It uses its server's instance role and assumes narrow roles for at most an hour. The read-only policy is **generated from the collectors**, and a test refuses any action that could read data.

<!-- diagram: integrations/aws-assume-role -->
```mermaid
%% Purpose: how OpsX gets short credentials for another AWS account.
sequenceDiagram
  autonumber
  participant H as EC2 metadata
  participant O as OpsX process
  participant S as AWS STS
  participant T as Target account role
  participant A as AWS API
  O->>H: credentials of the instance role
  H-->>O: temporary, rotated by AWS
  O->>S: AssumeRole role ARN, external id, session name
  S->>T: does the trust policy name this principal and external id?
  alt no
    S-->>O: AccessDenied, shown with the exact fix
  else yes
    T-->>O: temporary credentials, at most 1 hour
    O->>A: signed call
    A-->>O: answer
  end
  Note over O,A: an operation's session is named opsx-op-nnn, so CloudTrail links each call to its approval
```

<sub>Source: [aws-assume-role.mmd](diagrams/integrations/aws-assume-role.mmd) · [SVG](diagrams/integrations/aws-assume-role.svg)</sub>
<!-- /diagram -->

**From read-only to approved changes.** One command, run with an administrator's own sign-in, creates OpsX's management role. OpsX finds it, proves what it allows with `DryRun`, and asks for approval on every change. The trust policy names the role AWS itself says OpsX runs as.

<!-- diagram: integrations/aws-management -->
```mermaid
%% Purpose: from an account OpsX only reads to approved changes, without pasting a role, and where each step is proven.
sequenceDiagram
  autonumber
  actor A as OpsX admin
  participant O as OpsX
  participant S as AWS CloudShell, administrator
  participant W as AWS IAM and EC2
  actor L as SOC lead
  A->>O: Accounts › Enable management
  O->>W: GetCallerIdentity: which role am I?
  alt OpsX has no AWS role
    O-->>A: says so, shows no command
  else it has one
    O-->>A: one command: template, that role, this account's Regions
  end
  A->>S: paste it
  S->>S: right account? shows what it creates, asks
  S->>W: stack OpsX-Manage-…: role OpsX-Operator-Routine-…
  loop every 10 seconds while the page is open
    O->>W: AssumeRole with the external id
  end
  O->>W: Start, Stop, Reboot, CreateTags, CreateSnapshot with DryRun
  W-->>O: allowed or not, and nothing happens
  O->>O: registers the role, adds one rule: approval needed
  Note over O,L: From now on a change can be requested. Reading never stopped.
  A->>O: request: stop an instance
  L->>O: approves
  O->>W: StopInstances, then reads the state back
```

<sub>Source: [aws-management.mmd](diagrams/integrations/aws-management.mmd) · [SVG](diagrams/integrations/aws-management.svg)</sub>
<!-- /diagram -->

### 14.3 Conclusions

| | |
|---|---|
| **Read** | Configuration, state, findings, cost |
| **Derived** | Public or private subnet, reachable from the internet, dependencies, owner |
| **Unknown, and said so** | Real traffic, effective permissions, what is inside storage |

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

<sub>Source: [security-finding.mmd](diagrams/engineering/security-finding.mmd) · [SVG](diagrams/engineering/security-finding.svg)</sub>
<!-- /diagram -->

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

<sub>Source: [cost-analysis.mmd](diagrams/engineering/cost-analysis.mmd) · [SVG](diagrams/engineering/cost-analysis.svg)</sub>
<!-- /diagram -->

Cost, remaining credits, remaining budget and the payable amount are four numbers. OpsX never adds them together and never estimates what AWS didn't say.

**Owner of a resource:** an approved tag rule, else a registered server on it, else a dedicated account. Otherwise *unassigned*. Never a guess.

More: [integrations/aws.md](integrations/aws.md).

## 15. Reaching servers

<!-- diagram: integrations/agent-communication -->
```mermaid
%% Purpose: the five programs OpsX may have on a server, and that none of them can do another's job.
flowchart LR
  subgraph ch["One channel each"]
    c1["OpsX-Commands<br/>user opsx-diag"]
    c2["OpsX-SplunkControl<br/>user opsx-splunkctl"]
    c3["OpsX-SplunkConfig<br/>user opsx-splunkconf"]
    c4["OpsX-FileRead<br/>user opsx-fsread"]
    c5["OpsX-RecoveryExport<br/>user opsx-recover"]
  end
  p1["opsx-diag: a fixed list of read-only<br/>commands, each also an approved rule"]
  p2["opsx-splunkctl: status, logs,<br/>start, stop, restart"]
  p3["opsx-splunkconf: list, read, find,<br/>btool; secrets hidden"]
  p4["opsx-fsread: list, read, find;<br/>unprivileged, secrets hidden"]
  p5["opsx-recover: discover, back up to S3;<br/>accepts only plans OpsX signed"]
  c1 --> p1
  c2 --> p2
  c3 --> p3
  c4 --> p4
  c5 --> p5
```

<sub>Source: [agent-communication.mmd](diagrams/integrations/agent-communication.mmd) · [SVG](diagrams/integrations/agent-communication.svg)</sub>
<!-- /diagram -->

OpsX has no shell anywhere. On a server there are up to five small programs, each with one job, its own user and its own credential. OpsX sends one word and one argument; the program decides whether that is allowed.

<!-- diagram: integrations/ssh-ssm-execution -->
```mermaid
%% Purpose: the same request over two channels, ending at the same fixed program.
flowchart TB
  req["Request: one verb, one argument<br/>base64url JSON"]
  rule{"Channel of this server<br/>for this purpose"}
  subgraph ssh["SSH"]
    k["Private key of this purpose<br/>host key pinned"]
    fc["authorized_keys: command=…<br/>no pty, no forwarding"]
  end
  subgraph ssmb["AWS SSM"]
    sc["SendCommand on document OpsX-*<br/>allowedPattern checks the argument"]
    ag["SSM agent, root<br/>starts the fixed program"]
  end
  prog["Fixed program on the server<br/>drops to its own user"]
  ans["Answer: one line<br/>marker + base64(zlib(JSON))"]
  err["Exit 2 refused · 3 not set up · 4 failed"]
  req --> rule
  rule --> k --> fc --> prog
  rule --> sc --> ag --> prog
  prog --> ans
  prog --> err
```

<sub>Source: [ssh-ssm-execution.mmd](diagrams/integrations/ssh-ssm-execution.mmd) · [SVG](diagrams/integrations/ssh-ssm-execution.svg)</sub>
<!-- /diagram -->

**Diagnostic commands** for workflows follow the same idea, twice. `df -h` is split into arguments by OpsX; a pipe, a semicolon or a quote is refused, not escaped; the arguments must match a pattern that someone else approved. Then the server decides again: `opsx-diag` runs only read-only programs from its own fixed list, as an unprivileged user, and hides secrets in the answer.

**Power and connection are two answers.** A server that doesn't answer may well be running, so OpsX never calls it stopped.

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

<sub>Source: [server-status.mmd](diagrams/engineering/server-status.mmd) · [SVG](diagrams/engineering/server-status.svg)</sub>
<!-- /diagram -->

More: [integrations/ssh-and-ssm.md](integrations/ssh-and-ssm.md).

## 16. Connecting an environment

<!-- diagram: integrations/universal-connection -->
```mermaid
%% Purpose: Add connection: one button, one command, then everything is found and verified.
sequenceDiagram
  autonumber
  actor A as Admin
  participant O as OpsX
  participant G as GitHub release
  participant E as CloudShell or the server
  participant X as AWS, server, Splunk
  A->>O: Add connection, copy the command
  O->>O: session with its own keys, code valid 1 hour
  A->>E: paste the command
  E->>G: download the signed files
  E->>E: check SHA-256 and RSA signature before running anything
  E->>X: look only: account, servers, Splunk, bucket
  E-->>A: what was found, and everything it would change
  A->>E: continue? yes
  E->>X: roles, documents, agents, read-only Splunk user
  E-->>O: what was made: SSM parameter, or one line the person pastes
  loop steps: identify, configure, connect, verify
    O->>X: checks each part itself
  end
  O-->>A: Connected, 5 of 5, or what needs a person
```

<sub>Source: [universal-connection.mmd](diagrams/integrations/universal-connection.mmd) · [SVG](diagrams/integrations/universal-connection.svg)</sub>
<!-- /diagram -->

Set-up by hand had six steps in three consoles and went wrong. Now it is one button and one command. The design had to answer three questions:

- **Who has the rights?** The person. The command runs with their sign-in in CloudShell or with `sudo`; OpsX never receives administrator rights or a Splunk admin password.
- **Why trust a pasted command?** It is short and readable; what it downloads is checked against a SHA-256 and an RSA signature before anything runs; `--review` shows everything without changing anything.
- **What if it breaks off?** Run it again. Every step looks before it acts, so a second run repairs instead of duplicating.

Afterwards OpsX checks each part itself. "Connected, 4 of 5" names the part that isn't possible there. *Disconnect* removes exactly what connecting made, after showing the list.

More: [operations/connect-environment.md](operations/connect-environment.md).

## 17. Automation

| Runs by itself | What | Changes anything? |
|---|---|---|
| Investigations | Read-only playbooks when a problem opens | No |
| Discovery | Splunk every 6 h, servers every 24 h, AWS per collector | No |
| Backup schedules | As saved | Writes to S3 only |
| Change recording, verification | Always | No |

**Workflow Studio** is for diagnosis an engineer repeats: pick servers, run `df -h`, filter, note a finding, mail colleagues.

<!-- diagram: automation/workflow-execution -->
```mermaid
%% Purpose: how the workflow runner executes a published version.
flowchart TB
  trig["A person runs it<br/>(or a test run of the draft)"]
  run["workflow_runs row<br/>a copy of the version and limits"]
  claim["Runner claims it<br/>heartbeat; resumes after a restart"]
  next{"Next node<br/>by the graph"}
  diag["Diagnostic: Splunk, AWS read,<br/>allowed command, HTTP read"]
  inter["Internal: targets, problems, sources,<br/>stored AWS data, finding, email"]
  logic["Logic: condition, loop, filter,<br/>transform, Code in a sandbox"]
  appr["Approval: waits for another person"]
  tgt["Per target, at most 10 at once"]
  fin["Summary, steps with input and output,<br/>kept 90 days"]
  no["Nodes that change systems<br/>are refused by the registry"]
  trig --> run --> claim --> next
  next --> diag --> tgt --> next
  next --> inter --> next
  next --> logic --> next
  next --> appr --> next
  next -->|"end, limit or cancel"| fin
  no -.- next
```

<sub>Source: [workflow-execution.mmd](diagrams/automation/workflow-execution.mmd) · [SVG](diagrams/automation/workflow-execution.svg)</sub>
<!-- /diagram -->

A workflow is started by a person. Publishing needs a SOC lead. Its nodes belong to classes, and the registry **refuses the class "change"**: a workflow can't alter a system, whatever someone draws. Own code runs in QuickJS inside WebAssembly, without network or files, for at most 5 seconds.

More: [automation/workflow-studio.md](automation/workflow-studio.md).

## 18. Changes and operations

There are two different things:

- A **change request** is work a person does. OpsX keeps the decision and the evidence, and checks afterwards.
- An **operation** is something OpsX does itself.

### 18.1 An operation

<!-- diagram: automation/operation-execution -->
```mermaid
%% Purpose: one action from the button to the audit entry.
sequenceDiagram
  autonumber
  actor R as Requester
  participant A as API
  participant D as Database
  actor P as Approver
  participant O as Operator
  participant T as Target (AWS or server)
  R->>A: open the resource: what may I do now?
  A->>T: read an instance's state, read-only
  A-->>R: actions, each with the reason if it isn't available
  R->>A: preview
  A->>T: read the current state
  A-->>R: changes, impact, risk, approvals needed
  R->>A: request, with an idempotency key
  A->>D: operation with the state hash
  P->>A: approve (critical: with password, two people)
  A->>D: approval, the trigger refuses the requester
  O->>D: claim
  O->>T: read again: same state hash?
  O->>T: execute once, with the change role or fixed program
  loop until seen or timed out
    O->>T: read back
  end
  O->>D: outcome, every step, audit entry
  D-->>R: Change history shows it, it can be sent to a manager
```

<sub>Source: [operation-execution.mmd](diagrams/automation/operation-execution.mmd) · [SVG](diagrams/automation/operation-execution.svg)</sub>
<!-- /diagram -->

<!-- diagram: automation/operation-lifecycle -->
```mermaid
%% Purpose: the states of one operation (AWS or Splunk).
stateDiagram-v2
  state "Waiting for approval" as wait
  state "Queued" as queued
  state "Prechecking" as pre
  state "Executing" as exec
  state "Verifying" as ver
  state "Succeeded" as ok
  state "Failed" as failed
  state "Unknown" as unknown
  state "Rejected, cancelled or expired" as ended
  [*] --> wait: policy or risk needs a person
  [*] --> queued: policy allows it directly
  wait --> queued: enough approvals
  wait --> ended: rejected, cancelled, too old
  queued --> pre: operator claims it
  pre --> failed: state changed, policy or set-up no longer fits
  pre --> exec: everything still true
  exec --> ver: request accepted
  exec --> failed: refused: nothing happened
  ver --> ok: expected state read back
  ver --> failed: clearly didn't happen
  ver --> unknown: can't be told
```

<sub>Source: [operation-lifecycle.mmd](diagrams/automation/operation-lifecycle.mmd) · [SVG](diagrams/automation/operation-lifecycle.svg)</sub>
<!-- /diagram -->

| Safeguard | Against |
|---|---|
| Catalog of typed actions | "Call any API" |
| Preview with the current state | Surprise |
| State hash, compared again before acting | An approval for a situation that no longer exists |
| Policy: no rule means no | Forgotten permissions |
| Risk floors: high 1, critical 2 approvers; production one level higher | Good intentions |
| Trigger in the database | A fault in the application |
| One process with the rights | Many ways to act |
| Sent once, then read back | Doing it twice; believing it worked |

**What a page offers.** The server answers, per person and resource, which actions are possible now and the one reason when one isn't. An EC2 instance shows Start, Stop and Reboot right beside its name, after reading its state from AWS:

<!-- diagram: automation/instance-power -->
```mermaid
%% Purpose: which power action an EC2 instance's page offers, and why it may not.
flowchart TB
  open(["An engineer opens the instance's page"])
  live["OpsX reads the state from AWS now<br/>read-only; stored state if AWS doesn't answer"]
  self{"Does OpsX itself<br/>run on it?"}
  can{"Change role, policy,<br/>not paused?"}
  state{"State"}
  no["Buttons off, with the one reason<br/>and who can change it"]
  wait["No buttons<br/>the state is read every 5 seconds"]
  start["Start"]
  stop["Stop · Reboot<br/>always need an approver"]
  pre["Preview, approval, one write, read-back<br/>as for every operation; the page follows the new state"]
  open --> live --> self
  self -->|"yes: stop, reboot"| no
  self -->|"no"| can
  can -->|"no"| no
  can -->|"yes"| state
  state -->|"stopped"| start
  state -->|"running"| stop
  state -->|"starting, stopping"| wait
  start --> pre
  stop --> pre
  classDef change fill:#fdeceb,stroke:#b42318
  classDef trust fill:#fff6e0,stroke:#c98a00
  class start,stop change
  class self,can trust
```

<sub>Source: [instance-power.mmd](diagrams/automation/instance-power.mmd) · [SVG](diagrams/automation/instance-power.svg)</sub>
<!-- /diagram -->

**OpsX's own server** can't be stopped, rebooted or resized through OpsX by anyone.

**Admin Override:** alone in a lab, an admin may authorize their own request: visible, with a reason, never in production, never for critical risk.

### 18.2 A change request

<!-- diagram: automation/change-request-lifecycle -->
```mermaid
%% Purpose: a change request from draft to closed. OpsX executes nothing here; people do the work.
stateDiagram-v2
  direction LR
  state "Draft" as draft
  state "Submitted" as sub
  state "Returned" as ret
  state "Approved" as app
  state "Scheduled" as sch
  state "Implemented" as imp
  state "Verified" as verd
  state "Verification failed" as vf
  state "Rejected" as rej
  state "Cancelled" as can
  [*] --> draft
  draft --> sub: send for approval
  sub --> app: another person approves
  sub --> rej: rejected, with a reason
  sub --> ret: changes asked
  ret --> sub: sent again
  app --> sch: has a window
  sch --> imp: the work is recorded
  app --> imp: the work is recorded
  imp --> verd: every condition met by fresh evidence
  imp --> vf: one failed, or no evidence by the deadline
  vf --> imp: done again
  verd --> [*]: closed
  draft --> can
  app --> can
```

<sub>Source: [change-request-lifecycle.mmd](diagrams/automation/change-request-lifecycle.mmd) · [SVG](diagrams/automation/change-request-lifecycle.svg)</sub>
<!-- /diagram -->

Verification needs evidence from **after** the work. If none arrives by the deadline, the verdict is *failed*, not *passed*.

### 18.3 History

<!-- diagram: automation/change-recording -->
```mermaid
%% Purpose: how every change is recorded by itself and ends in one tamper-evident history.
flowchart LR
  w["Any write through the API"]
  job["Background jobs, operator,<br/>the database itself"]
  rec["Change recorder<br/>handler's own entry, or a generic one;<br/>failures too; secrets removed"]
  aud[("audit_log<br/>append-only")]
  trg["Database trigger<br/>every configuration row:<br/>before and after"]
  rc2[("record_changes")]
  subgraph other["Other sources"]
    ct["CloudTrail events"]
    rc["AWS configuration changes"]
    wf["Workflow runs"]
    cv["Change verification"]
    sp["Splunk's change tracker"]
  end
  ing["Worker, every minute:<br/>normalize, classify, find the customer"]
  chain[("activity_events<br/>each row holds the hash of the one before")]
  hist["Change history page<br/>before and after"]
  mgr["Send to manager"]
  ver["Verify: walk the chain"]
  w --> rec --> aud --> ing
  w --> trg --> rc2 --> ing
  job --> trg
  other --> ing --> chain --> hist --> mgr
  chain --> ver
```

<sub>Source: [change-recording.mmd](diagrams/automation/change-recording.mmd) · [SVG](diagrams/automation/change-recording.svg)</sub>
<!-- /diagram -->

One history from seven sources: OpsX's own writes, the database's record of every changed configuration row, CloudTrail, AWS configuration differences, Splunk's change tracker, workflow runs and verifications. A difference in configuration isn't presented as someone's action unless CloudTrail says who did it.

Three layers make sure nothing is missing: the handler's own entry, a recorder around every write, and database triggers that keep the value before and after whoever wrote it. Every entry has the person's permanent id and role at that moment, the origin, and one id that ties request, approval, execution and changed rows together. Where a source doesn't know who acted, OpsX says *unknown person*.

<!-- diagram: security/audit-architecture -->
```mermaid
%% Purpose: the three layers that record a change, what each knows, and how they end in one history.
flowchart LR
  subgraph acts["Who acts"]
    web["Person, web app"]
    cli["Person, opsxctl or script"]
    job["Background job, operator,<br/>workflow runner"]
    psql["Someone in the database"]
  end
  guard["Guard<br/>refused: request.denied"]
  hand["Handler's own entry"]
  rec["Change recorder<br/>every other write, and failures"]
  trig["Database trigger<br/>every configuration row:<br/>before and after, secrets hidden"]
  ctx(["Request context:<br/>user, role, origin, one id"])
  aud[("audit_log")]
  rows[("record_changes")]
  subgraph ext["Changed outside OpsX"]
    ct["AWS CloudTrail"]
    diff["AWS resource, two reads"]
    spl["Splunk _configtracker"]
  end
  ing["Worker, every minute<br/>joins entry and values,<br/>finds the customer"]
  chain[("activity_events<br/>hash chain, 365 days")]
  page["Change history<br/>filter, follow one action, export"]
  web --> guard
  cli --> guard
  guard --> hand --> aud
  guard --> rec --> aud
  hand -.-> trig
  rec -.-> trig
  job --> trig
  psql --> trig
  ctx -.-> aud
  ctx -.-> trig
  trig --> rows
  aud --> ing
  rows --> ing
  ct --> ing
  diff --> ing
  spl --> ing
  ing --> chain --> page
```

<sub>Source: [audit-architecture.mmd](diagrams/security/audit-architecture.mmd) · [SVG](diagrams/security/audit-architecture.svg)</sub>
<!-- /diagram -->

What is recorded where is a [generated list](security/audit-coverage.md): a writing route or a table without a decision stops the build. More: [audit and change history](security/audit.md).

From any change an engineer can **send it to a manager**: OpsX shows exactly what will be sent, removes secrets, and offers only people who may see that customer.

More: [automation/README.md](automation/README.md).

## 19. Evidence and reporting

| Evidence | Why it can be believed |
|---|---|
| Check result | Says what was expected, what was found, when, and how fresh |
| Investigation | Every step shows the search it used |
| File or configuration excerpt | OpsX read it again itself; stored with its SHA-256, can't be edited |
| Change request evidence | Frozen when attached |
| Activity log | Hash chain: one changed row breaks it visibly |
| Delivery proof, report | Canonical text, SHA-256, Ed25519 signature |

<!-- diagram: security/evidence-signature -->
```mermaid
%% Purpose: how a proof or report is signed, and how anyone checks it without OpsX.
sequenceDiagram
  participant O as OpsX API
  participant K as Signing key
  participant D as Database
  participant V as Anyone with OpenSSL
  O->>O: canonical(answer): keys sorted, stable JSON
  O->>O: fingerprint = SHA-256 of that text
  K->>K: Ed25519 key derived from the master key
  O->>K: sign the canonical text
  K-->>O: signature and key id
  O->>D: store answer, fingerprint, signature, key id
  O-->>V: signed file: text, signature, public key
  V->>V: openssl pkeyutl -verify -rawin
  alt one character changed
    V-->>V: Signature Verification Failure
  else unchanged
    V-->>V: Signature Verified Successfully
  end
```

<sub>Source: [evidence-signature.mmd](diagrams/security/evidence-signature.mmd) · [SVG](diagrams/security/evidence-signature.svg)</sub>
<!-- /diagram -->

<!-- diagram: automation/customer-reporting -->
```mermaid
%% Purpose: from a page to a signed document.
flowchart TB
  page["Any page with evidence"]
  cap["Capture: text, every table row,<br/>chart data, whole diagrams"]
  doc["Document of plain parts<br/>findings: confirmed, suspected, not available"]
  aud{"For whom?"}
  int["Internal copy<br/>secrets hidden"]
  cust["Customer copy<br/>other customers, staff, searches,<br/>addresses, AWS ids removed"]
  srv["Server: checks, cleans,<br/>numbers RPT-nnnnn"]
  sig["SHA-256 and Ed25519"]
  out(["A4 pages: PDF, PNG, CSV,<br/>signed file, or to a manager"])
  page --> cap --> doc --> aud
  aud --> int --> srv
  aud --> cust --> srv
  srv --> sig --> out
```

<sub>Source: [customer-reporting.mmd](diagrams/automation/customer-reporting.mmd) · [SVG](diagrams/automation/customer-reporting.svg)</sub>
<!-- /diagram -->

In a report every finding is *confirmed*, *suspected* or *not available*. States have shapes and patterns, so a greyscale print says the same. A **customer copy** is cleaned on the server: other customers, searches, staff, OpsX's own servers, AWS identifiers, addresses and paths are removed. A person reads it before sending; rules can't know every name.

More: [operations/reports.md](operations/reports.md).

## 20. Backup and recovery

> Proven: backups are made, checked, and readable without OpsX. **Not proven: moving a whole environment to another place and running it there.**

<!-- diagram: recovery/backup-architecture -->
```mermaid
%% Purpose: who does what in a backup. OpsX directs; the data goes straight from the server to S3.
flowchart TB
  subgraph opsx["OpsX"]
    sel["Selection and schedules"]
    plan["Planner: what exactly,<br/>deterministic"]
    job["Signed plan + sealed session"]
    ver["Verification and upkeep"]
  end
  subgraph srv["Customer server"]
    agent["opsx-recover<br/>checks the signature"]
    dump["Consistent dumps<br/>pg_dump, mysqldump, splunk backup"]
    files["Folders and settings"]
    restic["Restic: split, deduplicate,<br/>compress, encrypt"]
  end
  subgraph s3["S3 bucket · versioned, not public"]
    repo[("repos/customer/server/application")]
    esc["escrow/customer/server/application.age"]
  end
  sel --> plan --> job -->|"SSM or SSH: no data, only ciphertext"| agent
  agent --> dump & files --> restic -->|"TLS, one-hour writer session"| repo
  opsx -->|"password for the recovery keys"| esc
  ver <-->|"reader session: read back, compare"| repo
```

<sub>Source: [backup-architecture.mmd](diagrams/recovery/backup-architecture.mmd) · [SVG](diagrams/recovery/backup-architecture.svg)</sub>
<!-- /diagram -->

**The idea.** A backup that needs the lost system to be read isn't a backup. So the data goes from the server straight to your bucket in a public format (Restic), and the key is with people, not with OpsX.

### 20.1 What is found and saved

The recovery agent lists applications, databases, containers, volumes, folders and settings. Each becomes an item you can tick. Databases are dumped with their own tools; Splunk's indexes are copied with their settings; what isn't recognised is listed as files only.

With each backup go two documents: what the server was (`SERVER.md`) and how to bring the application back (`APPLICATION.md`).

### 20.2 One job

<!-- diagram: recovery/backup-execution -->
```mermaid
%% Purpose: one backup job, including what happens when it breaks.
sequenceDiagram
  autonumber
  participant W as Worker
  participant A as Agent on the server
  participant S as STS and S3
  participant D as Database
  W->>D: due schedule or Back up now: one job per item
  W->>W: at most 1 job per server, 3 in all
  W->>S: repository exists? make it, escrow its password
  W->>S: writer session for this application, 1 hour
  W->>A: signed plan in chunks, secrets sealed to the server's key
  A->>A: verify signature, dump databases, then restic backup
  loop every 15 s
    W->>A: status
    A-->>W: step, bytes, speed
    W->>A: new session after 40 min
  end
  alt finished
    A-->>W: snapshot ids, file hashes, completeness
    W->>S: read every dump back, compare SHA-256
    W->>D: complete and verified, or why not
  else interrupted
    W->>A: continue: parts already in S3 aren't sent again
  else failed
    W->>D: retried up to the schedule's limit, then a notice
  end
```

<sub>Source: [backup-execution.mmd](diagrams/recovery/backup-execution.mmd) · [SVG](diagrams/recovery/backup-execution.svg)</sub>
<!-- /diagram -->

### 20.3 How Restic stores it

<!-- diagram: recovery/restic-s3 -->
```mermaid
%% Purpose: how Restic stores a backup: why the second one is small, and what S3 can see.
flowchart TB
  f["Files and dumps"]
  c["Content-defined chunks"]
  h{"Chunk already in<br/>the repository?"}
  skip["Only referenced"]
  z["Compressed, then AES-256"]
  pack["Pack files"]
  snap["Snapshot: tree of hashes"]
  subgraph s3["S3 sees"]
    d["data/, index/, snapshots/<br/>ciphertext and sizes"]
    k["keys/: the master key,<br/>encrypted with the password"]
  end
  old["Older object versions<br/>kept 30 days"]
  f --> c --> h
  h -->|"yes"| skip --> snap
  h -->|"no"| z --> pack --> snap --> d
  k -.-> d
  d -.-> old
```

<sub>Source: [restic-s3.mmd](diagrams/recovery/restic-s3.mmd) · [SVG](diagrams/recovery/restic-s3.svg)</sub>
<!-- /diagram -->

### 20.4 Keeping and removing

<!-- diagram: recovery/scheduling-retention -->
```mermaid
%% Purpose: when a schedule runs and which old backups may go.
flowchart TB
  due["Schedule due<br/>every n hours, or days and time in its time zone"]
  exp["Selection expanded against<br/>the newest discovery"]
  q["One job per item, no duplicates"]
  u{"New backup complete<br/>and verified?"}
  keep["Old backups stay"]
  v{"More than keep_last usable<br/>backups newer than it?"}
  hold{"On hold?"}
  forget["restic forget"]
  prune["prune at the next upkeep:<br/>frees the space"]
  last["The last usable backup<br/>is never removed"]
  due --> exp --> q --> u
  u -->|"no"| keep
  u -->|"yes"| v
  v -->|"no"| keep
  v -->|"yes"| hold
  hold -->|"yes"| keep
  hold -->|"no"| forget --> prune
  keep -.- last
```

<sub>Source: [scheduling-retention.mmd](diagrams/recovery/scheduling-retention.mmd) · [SVG](diagrams/recovery/scheduling-retention.svg)</sub>
<!-- /diagram -->

Only complete and verified backups count. A month of failed runs can't push out the last good copy.

### 20.5 Keys

<!-- diagram: recovery/recovery-keys -->
```mermaid
%% Purpose: key architecture: several people can open the backups, OpsX alone isn't needed.
flowchart TB
  gen["Key made in the browser or with age-keygen;<br/>only the public half is sent"]
  subgraph keys["Active recovery keys"]
    k1["Primary, at least one"]
    k2["Second person or safe"]
  end
  pw["Password of one repository<br/>random, sealed in OpsX"]
  esc["One .age file per repository,<br/>readable by each active key"]
  mk["OpsX master key,<br/>escrowed the same way"]
  ret["Retired key: nothing new is sealed to it;<br/>older backups still open with it"]
  gen --> keys
  keys --> esc
  pw --> esc
  mk --> esc
  k2 -.-> ret
```

<sub>Source: [recovery-keys.mmd](diagrams/recovery/recovery-keys.mmd) · [SVG](diagrams/recovery/recovery-keys.svg)</sub>
<!-- /diagram -->

Each repository has its own random password. OpsX keeps it sealed to work with it, and stores it in the bucket encrypted for every recovery key. The private key is made in the browser or with `age-keygen`; only its public half reaches OpsX.

### 20.6 What "verified" means

<!-- diagram: recovery/repository-verification -->
```mermaid
%% Purpose: the levels of proof, and what each one doesn't prove.
flowchart TB
  l0["Run finished<br/>the agent says so"]
  l1["Complete<br/>every planned part is in it"]
  l2["Verified<br/>dumps and documents up to 1 GiB<br/>read back, SHA-256 equal"]
  l3["Structure checked<br/>restic check, daily"]
  l4["Restored<br/>a person restored and recorded it"]
  l5["Application works<br/>its own checks passed after a restore"]
  l0 --> l1 --> l2 --> l3 --> l4 --> l5
  note["OpsX proves up to here by itself"]
  note2["Only a restore test proves these"]
  l3 -.- note
  l5 -.- note2
  classDef n fill:#fff8e6,stroke:#e0b54a
  class note,note2 n
```

<sub>Source: [repository-verification.mmd](diagrams/recovery/repository-verification.mmd) · [SVG](diagrams/recovery/repository-verification.svg)</sub>
<!-- /diagram -->

### 20.7 Without OpsX

<!-- diagram: recovery/independent-recovery -->
```mermaid
%% Purpose: reading a backup with AWS and a recovery key only: no OpsX, no database, no server of ours.
sequenceDiagram
  autonumber
  actor P as Person with a recovery key
  participant C as Any Linux computer or CloudShell
  participant S as S3 bucket
  P->>C: AWS sign-in that may read the bucket
  C->>S: list escrow/ and repos/
  C->>S: get escrow/…/application.age
  P->>C: age private key (offline copy)
  C->>C: age --decrypt: the repository's password
  C->>S: restic snapshots
  S-->>C: what exists, when, from which host
  C->>S: restic restore snapshot into an empty folder
  S-->>C: files, restic checks every hash
  P->>C: follow APPLICATION.md and SERVER.md in the backup
```

<sub>Source: [independent-recovery.mmd](diagrams/recovery/independent-recovery.mmd) · [SVG](diagrams/recovery/independent-recovery.svg)</sub>
<!-- /diagram -->

```bash
aws s3 cp s3://<bucket>/escrow/<customer>/<server>/<application>.age .
age -d -i recovery.key <application>.age                  # the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<application>
export RESTIC_PASSWORD='<password>'
restic snapshots
restic restore latest --target ./out --verify
```

OpsX backs itself up the same way, with its master key escrowed beside it, so a new OpsX can be built from the bucket and a recovery key.

### 20.8 Who can do what in the bucket

A server gets a session for one hour and one application's folder. It can add, but not delete. So a compromised server can't destroy its own backups; versioning keeps what it might overwrite for 30 days.

More: [recovery/README.md](recovery/README.md), step by step: [independent-recovery.md](recovery/independent-recovery.md).

## 21. Security

### 21.1 Signing in and permissions

<!-- diagram: security/sign-in -->
```mermaid
%% Purpose: signing in, the lock, and what the browser holds afterwards.
sequenceDiagram
  autonumber
  actor P as Person
  participant A as API /auth
  participant D as Database
  P->>A: POST /auth/login username, password
  A->>D: find the user (lower case)
  alt unknown username
    A->>A: verify against a dummy hash, so the time is the same
    A-->>P: 401 Username or password is wrong
  else locked
    A-->>P: 401 Account locked, try again after 15 minutes
  else wrong password
    A->>D: failed_attempts + 1, atomically
    Note over A,D: the 5th failure sets locked_until = now + 15 min
    A-->>P: 401 Username or password is wrong
  else right password
    A->>D: reset the counter, only if nothing locked it meanwhile
    A->>D: store SHA-256 of a random 32-byte token, 8 h
    A-->>P: cookie opsx_session: HttpOnly, SameSite=Strict
    Note over P,A: a temporary password allows only choosing a new one
  end
```

<sub>Source: [sign-in.mmd](diagrams/security/sign-in.mmd) · [SVG](diagrams/security/sign-in.svg)</sub>
<!-- /diagram -->

<!-- diagram: security/authorization -->
```mermaid
%% Purpose: the checks between a request and its handler, in order.
flowchart TB
  r(["Request"])
  w{"Write method?"}
  h{"X-OpsX-Request: 1?"}
  p{"Route marked @Public?"}
  s{"Valid session,<br/>user not disabled?"}
  t{"Temporary password<br/>still set?"}
  ro{"Role in @Roles?"}
  sc{"Account limited<br/>to some customers?"}
  d{"Route declared<br/>@CustomerScope?"}
  own{"Customer in the<br/>person's list?"}
  ok(["Handler runs"])
  no1["403 Missing request header"]
  no2["401 Sign in required"]
  no3["403 Finish signing in first"]
  rec["A refused write is recorded:<br/>request.denied"]
  no4["403 Your role does not allow this"]
  no5["403 Not available to limited accounts"]
  no6["403 Your account doesn't include this customer"]
  r --> w
  w -->|"yes"| h
  w -->|"no"| p
  h -->|"no"| no1
  h -->|"yes"| p
  p -->|"yes"| ok
  p -->|"no"| s
  s -->|"no"| no2
  s -->|"yes"| t
  t -->|"yes, and not @AnyStage"| no3
  t -->|"no"| ro
  ro -->|"no"| no4
  ro -->|"yes, or no roles named"| sc
  sc -->|"no"| ok
  sc -->|"yes"| d
  d -->|"no: fails closed"| no5
  d -->|"global or filtered"| ok
  d -->|"a route parameter"| own
  own -->|"no"| no6
  own -->|"yes"| ok
  no4 -.-> rec
  no5 -.-> rec
  no6 -.-> rec
  classDef stop fill:#fdeceb,stroke:#b42318
  classDef go fill:#e6f3f2,stroke:#0b7a75
  class no1,no2,no3,no4,no5,no6 stop
  class ok go
```

<sub>Source: [authorization.mmd](diagrams/security/authorization.mmd) · [SVG](diagrams/security/authorization.svg)</sub>
<!-- /diagram -->

Passwords are hashed with scrypt, locked after five failures in the database itself, and checked against a dummy hash when the name is unknown. Sessions are random, stored only as a hash, and end after 8 hours.

### 21.2 Customers apart

<!-- diagram: security/customer-isolation -->
```mermaid
%% Purpose: the layers that keep one customer's data away from another's reader.
flowchart LR
  subgraph who["Who asks"]
    all["Account that sees all customers<br/>(every admin)"]
    lim["Account limited to a list<br/>user_customers"]
  end
  guard["Guard: scopeProblem()<br/>undeclared route = refused"]
  filt["Filtered handlers:<br/>customer_id = ANY(allowed)"]
  data[("Rows carry customer_id")]
  subgraph out["What leaves OpsX"]
    share["Send to manager:<br/>only people who may see that customer"]
    repi["Internal report:<br/>secrets hidden"]
    repc["Customer copy:<br/>other customers, staff, searches,<br/>AWS ids, addresses and paths removed"]
  end
  all --> data
  lim --> guard --> filt --> data
  data --> share
  data --> repi
  data --> repc
```

<sub>Source: [customer-isolation.mmd](diagrams/security/customer-isolation.mmd) · [SVG](diagrams/security/customer-isolation.svg)</sub>
<!-- /diagram -->

The rule **fails closed**: a route that doesn't declare how it keeps customers apart refuses limited accounts. Today few routes declare it, so such accounts are safe but can do little.

### 21.3 Secrets

<!-- diagram: security/secret-management -->
```mermaid
%% Purpose: every kind of secret, where it lives, and what never holds it.
flowchart LR
  subgraph server["On the OpsX server"]
    env["deploy/.env, mode 600<br/>master key, database password, setup token"]
    subgraph dbs["PostgreSQL, sealed with the master key"]
      c1["Splunk tokens, SSH keys, HTTP and SMTP credentials"]
      c2["AWS role ARNs and external ids"]
      c3["Mailbox refresh tokens, app passwords"]
      c4["Restic repository passwords"]
    end
    hash["Password hashes (scrypt) and session hashes (SHA-256)<br/>not reversible"]
  end
  subgraph never["Never in OpsX"]
    n1["Splunk admin password"]
    n2["AWS administrator credentials"]
    n3["Recovery private keys"]
    n4["Backup content"]
  end
  subgraph masked["Hidden before they arrive"]
    m1["Secret values in server files and Splunk configuration<br/>masked by the program on the server"]
    m2["Secrets in audit, evidence and reports<br/>removed by redact() and report-clean"]
  end
  env -.->|"opens"| dbs
```

<sub>Source: [secret-management.mmd](diagrams/security/secret-management.mmd) · [SVG](diagrams/security/secret-management.svg)</sub>
<!-- /diagram -->

AES-256-GCM with a key that is not in the database. A stolen dump opens nothing. The API never returns a secret; logs, audit, evidence and reports pass a filter that removes them.

### 21.4 Acting safely

<!-- diagram: security/operational-safeguards -->
```mermaid
%% Purpose: the safeguards an action passes before it can change anything.
flowchart TB
  a["1 · Catalog<br/>only known, typed actions exist;<br/>never stop or reboot OpsX's own server"]
  b["2 · Preview<br/>current state, impact, risk, state hash"]
  c["3 · Policy<br/>no rule = denied; deny beats approve beats allow"]
  d["4 · Approval<br/>high risk: one other person<br/>critical: two, each with their password"]
  e["5 · Production<br/>one risk level higher;<br/>Splunk stop and restart need a change request"]
  f["6 · Operator recheck<br/>policy, role, set-up, override, state hash"]
  g["7 · One at a time per target<br/>own change role or fixed program"]
  h["8 · Read-back<br/>succeeded only when seen; else failed or unknown"]
  i["9 · Record<br/>audit, activity log, change history"]
  kill["Kill switch<br/>pauses every operation"]
  a --> b --> c --> d --> e --> f --> g --> h --> i
  kill -.-> f
  classDef k fill:#fdeceb,stroke:#b42318
  class kill k
```

<sub>Source: [operational-safeguards.mmd](diagrams/security/operational-safeguards.mmd) · [SVG](diagrams/security/operational-safeguards.svg)</sub>
<!-- /diagram -->

### 21.5 What is left

No second factor. No change of the master key. TLS is up to a proxy or tunnel. Whoever can use Docker on the server has everything. These are written down in the [threat model](security/threat-model.md), with what each control does and doesn't cover.

More: [security/README.md](security/README.md).

---

## 22. Deployment and operation

<!-- diagram: deployment/install -->
```mermaid
%% Purpose: from an empty server to the first verdict.
flowchart TB
  a["Linux server: Docker with Compose,<br/>git, openssl, curl"]
  b["git clone, check out the release tag"]
  c["cli/opsxctl init<br/>deploy/.env with new secrets, mode 600"]
  d["Copy the master key to a safe place"]
  e["cli/opsxctl start<br/>build, migrate, start, wait until healthy"]
  f["Open through a tunnel,<br/>create the first admin"]
  g["Add connection: one command"]
  h["Discovery proposes; approve the baselines"]
  i(["First verdicts within 5 minutes"])
  a --> b --> c --> d --> e --> f --> g --> h --> i
```

<sub>Source: [install.mmd](diagrams/deployment/install.mmd) · [SVG](diagrams/deployment/install.svg)</sub>
<!-- /diagram -->

```bash
git clone https://github.com/WaleedAlBalushi/OpsX.git && cd OpsX
cli/opsxctl init && cli/opsxctl start && cli/opsxctl doctor
```

| Task | Command |
|---|---|
| Health, logs | `cli/opsxctl doctor`, `cli/opsxctl logs worker` |
| Update | `cli/opsxctl backup`, `git checkout <tag>`, `cli/opsxctl start` |
| Roll back | `git checkout <older tag>`, `cli/opsxctl start` |

<!-- diagram: deployment/update-rollback -->
```mermaid
%% Purpose: updating without losing anything, and going back.
flowchart TB
  b["cli/opsxctl backup"]
  p["git fetch, check out<br/>the new tag"]
  s["cli/opsxctl start<br/>both images built before anything stops"]
  m{"migrate ok?"}
  h{"doctor healthy?"}
  ok(["Done"])
  r["Check out the previous tag,<br/>cli/opsxctl start"]
  db["Only if data is damaged:<br/>pg_restore the dump"]
  b --> p --> s --> m
  m -->|"yes"| h
  m -->|"no: rolled back by itself"| r
  h -->|"yes"| ok
  h -->|"no"| r
  r -.-> db
```

<sub>Source: [update-rollback.mmd](diagrams/deployment/update-rollback.mmd) · [SVG](diagrams/deployment/update-rollback.svg)</sub>
<!-- /diagram -->

**Three things to keep outside the server:** the master key, a recovery private key, and the name of the bucket.

Needs 2 cores, 2 GB of memory with swap, 20 GB of disk. Listens on localhost only.

More: [deployment/README.md](deployment/README.md), daily guides: [operations/README.md](operations/README.md).

## 23. Testing

<!-- diagram: testing/test-layers -->
```mermaid
%% Purpose: which test proves what, from fastest to closest to reality.
flowchart TB
  u["Unit tests, vitest<br/>rules without database or network"]
  t["Types, unused code<br/>tsc strict"]
  a["Agent tests, bash and Python<br/>the real programs on a throwaway system"]
  s["Smoke test<br/>whole stack from empty, over the API"]
  e["EC2 operations test<br/>OpsX against a stand-in for AWS that changes state"]
  f["Recovery flow test<br/>agent, S3 gateway, Restic, OpsX"]
  b["Page comparison<br/>every page in a real browser, on fixtures"]
  l["Lab<br/>real Splunk and AWS, by the owner"]
  t --> u --> a --> s --> e --> f --> b --> l
```

<sub>Source: [test-layers.mmd](diagrams/testing/test-layers.mmd) · [SVG](diagrams/testing/test-layers.svg)</sub>
<!-- /diagram -->

| Layer | Proves |
|---|---|
| 917 server and 132 web unit tests | The rules, at their edges |
| Agent tests | The programs on servers refuse what they should |
| Smoke test, 414 checks | A fresh installation works, with roles, isolation and every main feature |
| EC2 operations and audit, 68 checks | Enabling management, start, stop, reboot, the audit trail, filter counts, health reasons, against a stand-in for AWS |
| Recovery flow | Backups end to end against an S3 gateway |
| Page comparison | 112 pages unchanged by the finalization |
| Lab | Real Splunk and AWS, by hand |

Results of this release with their commit: [testing/results.md](testing/results.md). What isn't tested is listed in [testing/README.md](testing/README.md#5-what-isnt-tested).

## 24. Operational workflows, end to end

### 24.1 A firewall goes silent

| Time | Who | What |
|---|---|---|
| 09:41 | — | `fw01` sends its last event |
| 09:46 | OpsX | *Late*, on screen only |
| 09:51 | OpsX | *Not reporting*. A problem opens; the investigation finds the rest of the index arriving and Splunk healthy |
| 09:52 | OpsX | Grouped with the lost forwarder `hf-02`; one email |
| 09:55 | Engineer | Opens the situation: cause, what was ruled out, what to check. Takes it |
| 10:10 | Engineer | The forwarder's disk was full; frees space, restarts it |
| 10:12 – 10:22 | OpsX | Healthy, healthy, healthy: closed, verified |
| 10:32 | OpsX | Searches 09:41 – 10:11 again: everything arrived late, nothing is lost |
| Next day | SOC lead | Confirms the cause. The next time, OpsX says *seen before* |
| End of month | SOC lead | The customer report shows 30 minutes of late data and no loss |

### 24.2 "Did you receive our logs?"

Customer › Telemetry › *Delivery check*: source, from, to. After some seconds: a sentence, a chart, gaps, late periods. *Report*, customer copy, read it, send it. The customer can verify the signature with OpenSSL.

### 24.3 Restarting a customer's Splunk

Splunk › *Control* › Restart. The preview shows what stops meanwhile. In production: an approved change request, two approvers with their passwords, and the server's name typed. The operator runs `restart`, then waits for a **new** start time and for REST to answer. The history shows before and after.

### 24.4 Stopping an instance overnight

Cloud › Resources › the instance. It says *Running*, and under its name stand *Stop* and *Reboot*. The engineer presses *Stop*: the preview names the volumes that stay, the OpsX connections that will go silent, and that a SOC lead must approve. The lead opens the same page, sees the waiting operation and approves. The page shows *Stopping*, then *Stopped*, and offers *Start*. Change history has who asked, who approved, before and after, and AWS's own record of the call.

### 24.5 An AWS finding

Cloud › Security: "Port 22 open to the internet on 3 instances", one finding, with the rule, the route and the addresses. *How to fix* offers "Remove an inbound rule" as an operation. After approval and the next read, the finding is gone, and the history says who, when and why.

### 24.6 A server is lost

Recovery shows its last verified backup. On a new server an engineer runs five commands with the recovery key and follows `APPLICATION.md`. OpsX isn't needed.

*All examples are simulated.*

## 25. Limitations

| Area | Today |
|---|---|
| Use | Lab only; simulated customers |
| Environment move | Not tested as a whole |
| Sign-in | One factor |
| Limited accounts | Can use few pages |
| Availability | One server |
| SIEM | Splunk Enterprise; Splunk Cloud read-only |
| Cloud | AWS |
| Servers | Linux |
| Workflows | Started by hand |
| Security test | None by a third party |

The complete and current list with the open points of the lab: [product/limitations.md](product/limitations.md).

## 26. Maintenance

| How often | What |
|---|---|
| Daily | *Platform health*: rounds, failed jobs, disk |
| Weekly | Blind spots and waiting proposals; recovery items that aren't protected |
| Monthly | `npm audit` in `server` and `web`; AWS coverage for new missing permissions |
| Quarterly | Restore one application without OpsX; review users, policies and allowed commands |
| Per release | The checks in [CONTRIBUTING.md](../CONTRIBUTING.md), from a fresh clone |

**Where knowledge lives.** Guides explain, generated references list, and the comment in the code is the source of the reference. `node docs/tools/check.mjs` fails when a link breaks, a diagram isn't used or a generated file is old. What is documented, drawn and tested: [COVERAGE.md](COVERAGE.md).

**Debt worth paying:** move the rest of `web/src/pages` and `web/src/console` into the design system; split `AwsControl.tsx`, `SplunkConfig.tsx` and `splunk-reads.ts`; drop the 14 unused tables after a decision.

## 27. Extending OpsX

| To add | Touch | Don't |
|---|---|---|
| A check | Rule and test in `checks.ts`, run it in `runner.ts`, describe it in `assurance-checks.md` | Answer Healthy without evidence |
| An AWS service | One collector in `aws/collectors`, registered in `index.ts` | Read data or secrets |
| A workflow node | One file in `workflows/nodes` | Use the class *change* |
| An action that changes something | An entry in `operations/catalog.ts` or `actions-*.ts` with precondition, plan, execute, verify | Call it successful before reading back |
| A page | `app/pages`, a route, an entry in `nav.ts` | Give a resource a second home |
| A SIEM | An adapter in `siem/`, a connector that returns OpsX's own facts | Add vendor tables or pages |
| A cloud | A provider in `cloud/`, its own collectors | Bend the AWS ones |
| A table | A new migration with a comment above it | Edit an applied one |

Step by step: [CODE_MAP.md](CODE_MAP.md#recipes).

**What would help most next:** a second factor and single sign-on; customer scope on every route; a tested environment move; workflows on a schedule; Microsoft Sentinel as the second SIEM.

## 28. Glossary

| Term | Meaning |
|---|---|
| Allowance | The daily volume a contract includes |
| Baseline | All approved expectations of a customer |
| Blind spot | Something OpsX can't vouch for, and says so |
| Canonical JSON | The same content always written the same way, so it has one fingerprint |
| Check | The comparison of one expectation with evidence |
| Condition | Healthy, Degraded, Broken, Unknown |
| Coverage | What OpsX can read and judge, and what it can't |
| Envelope, sealed | Encrypted so that only the right process or key can open it |
| Escrow | A repository's password, stored encrypted for the recovery keys |
| Evidence quality | Fresh, stale, empty, integration failed, not configured, never observed |
| Finding | A statement with its certainty: confirmed, suspected, not available |
| Forwarder | The Splunk program that sends a server's logs |
| Operation | A change OpsX makes after approval |
| Operator | The one process that may change infrastructure |
| Playbook | A fixed set of read-only questions |
| Problem | An expectation that isn't Healthy, with its history |
| Read-back | Looking again after a change |
| Situation | Problems with one probable cause |
| SPL | Splunk's search language |
| SSM | AWS Systems Manager: runs a document on a server without SSH |
| State hash | Fingerprint of a target when a change was approved |
| Verified recovery | Three healthy checks in a row with fresh evidence |
