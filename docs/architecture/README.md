# System architecture

How OpsX is built, what each part does, how the parts talk, and where trust changes. Decisions and their reasons are in [the decision records](../decisions/README.md); every module is listed in [the backend reference](../backend/module-reference.md).

**The whole platform on one page:** [master architecture diagram](../diagrams/architecture/opsx-master-architecture.svg) ([source](../diagrams/architecture/opsx-master-architecture.mmd)).

**The short version, sized for an A4 page:** the main parts, which paths only read and which can change something, and the four security boundaries.

<!-- diagram: architecture/system-overview -->
```mermaid
%% Purpose: the system on one A4 page, release 3.2.0. Thin line: reads. Thick line: a change, only after approval. Red: can change infrastructure. Dashed: a key. Numbered boxes are the security boundaries. Full detail: opsx-master-architecture.
flowchart TB
  subgraph b1["1 · Users' browsers"]
    people["Viewer, Engineer,<br/>SOC lead, Admin"]
    webui["Web app<br/>React, served by nginx"]
  end

  subgraph b2["2 · OpsX server · Docker containers"]
    api["NestJS API<br/>deny by default: session, role,<br/>customer scope, CSRF header<br/>every write audited"]
    db[("PostgreSQL 17<br/>state, audit log,<br/>sealed secrets")]
    key["Master key<br/>deploy/.env,<br/>outside the database"]
    subgraph bg["Background processes"]
      worker["worker<br/>discovery, checks, situations,<br/>recovery checks, backups"]
      runner["workflow-runner<br/>diagnostic workflows,<br/>sandbox"]
      collector["aws-collector<br/>inventory, exposure,<br/>cost"]
      operator["operator<br/>approved changes only:<br/>recheck, run once, read back"]
    end
    readpath["Read-only connections<br/>Splunk read-only token · fixed read commands<br/>AWS Describe, List, Get"]
    changepath["Change connections<br/>catalogued actions · fixed programs<br/>AWS change role"]
  end

  subgraph b3["3 · Customer environments"]
    splunk[("Splunk Enterprise<br/>REST API, port 8089")]
    linux["Linux servers<br/>fixed OpsX programs,<br/>SSH or SSM"]
  end

  subgraph b4["4 · AWS"]
    awsread["Monitoring role<br/>read APIs"]
    awschange["Change role<br/>start, stop, reboot,<br/>tags, EBS snapshot"]
    s3[("S3 backup bucket<br/>encrypted Restic data")]
  end

  people --> webui
  webui -->|"HTTPS, session cookie"| api
  api <-->|"SQL"| db
  bg <-->|"SQL: jobs, results"| db
  key -.->|"opens secrets"| db

  api & worker & runner & collector --> readpath
  operator ==>|"after approval"| changepath
  readpath --> splunk & linux & awsread
  changepath ==> splunk & linux & awschange
  worker -->|"backups: an engineer's Back up now or schedule;<br/>secrets need a SOC lead or admin"| linux
  linux -->|"encrypted on the server"| s3

  classDef change fill:#fdeceb,stroke:#b42318,color:#131c2e
  classDef trust fill:#fff8e6,stroke:#e0b54a,color:#131c2e
  classDef brand fill:#e6f3f2,stroke:#0b7a75,color:#131c2e
  class operator,changepath,awschange change
  class key,api trust
  class readpath brand
```

<sub>Source: [system-overview.mmd](../diagrams/architecture/system-overview.mmd) · [SVG](../diagrams/architecture/system-overview.svg)</sub>
<!-- /diagram -->

**For a report, each sized for an A4 landscape page.** The detailed diagrams above and in [section 6](#6-from-a-fact-to-a-proof) stay the reference; these two leave out detail, not facts.

- [Comprehensive architecture](../diagrams/architecture/report-system-architecture.svg) ([source](../diagrams/architecture/report-system-architecture.mmd)): roles, web app, API, database and master key, the four background processes, read-only and change adapters, customer environments, AWS and backups. Teal only reads; red and thick can change infrastructure, only through the operator and as an operation policy allows (stop, reboot, tags, Splunk changes and high risk always need an approver, critical two). Routine backups start at once with no second approver; including secrets needs a SOC lead or admin.
- [End-to-end operational workflow](../diagrams/architecture/report-operational-workflow.svg) ([source](../diagrams/architecture/report-operational-workflow.mmd)): eight stages in three columns, from Add connection and collection to signed evidence. A manual change is done by people outside OpsX; a change request, when used, is verified from fresh evidence.

## 1. What surrounds OpsX

OpsX reads other systems and compares what it sees with what was promised. It starts every connection itself: no customer system ever connects to OpsX.

<!-- diagram: architecture/context -->
```mermaid
%% Purpose: who uses OpsX and which outside systems it talks to, with the direction of each connection.
flowchart LR
  subgraph people["People"]
    viewer["Viewer<br/>reads"]
    engineer["Engineer<br/>investigates, requests"]
    lead["SOC lead<br/>approves"]
    admin["Admin<br/>connects, sets up"]
  end
  opsx["OpsX<br/>one server, Docker Compose"]
  subgraph customers["Customer environments"]
    splunk[("Splunk Enterprise<br/>REST 8089")]
    servers["Linux servers<br/>fixed OpsX programs only"]
  end
  subgraph aws["AWS accounts"]
    awsapi["AWS APIs<br/>EC2, IAM, CloudTrail, Cost Explorer…"]
    ssm["Systems Manager<br/>OpsX-* documents"]
    s3[("S3 backup bucket<br/>Restic repositories")]
  end
  mail["Mail<br/>SMTP, Microsoft 365, Gmail"]
  http["Other HTTP APIs<br/>approved packages"]
  viewer & engineer & lead & admin -->|"HTTPS or SSH tunnel"| opsx
  opsx -->|"read-only token, pinned certificate"| splunk
  opsx -->|"SSH, forced command"| servers
  opsx -->|"SDK, read-only role"| awsapi
  opsx -->|"SendCommand, one document per purpose"| ssm
  ssm --> servers
  opsx -->|"sign sessions, verify, upkeep"| s3
  servers -->|"Restic, encrypted, one-hour session"| s3
  opsx -->|"notices, approval links"| mail
  opsx -->|"GET, or declared read-only POST"| http
  classDef main fill:#e6f3f2,stroke:#0b7a75,color:#131c2e
  class opsx main
```

<sub>Source: [context.mmd](../diagrams/architecture/context.mmd) · [SVG](../diagrams/architecture/context.svg)</sub>
<!-- /diagram -->

## 2. One installation

OpsX runs on one server with Docker Compose ([docker-compose.yml](../../deploy/docker-compose.yml)). Two images are built: `opsx-server` (one image, five long-running processes and the migration) and `opsx-web`.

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

<sub>Source: [containers.mmd](../diagrams/architecture/containers.mmd) · [SVG](../diagrams/architecture/containers.svg)</sub>
<!-- /diagram -->

| Container | Runs | Job | If it stops |
|---|---|---|---|
| `web` | nginx 1.27 | Serves the built React app, proxies `/api` | No page opens; monitoring goes on |
| `api` | [main.ts](../../server/src/main.ts) | Answers people and scripts, writes requests into the database | No page loads data; monitoring goes on |
| `worker` | [worker.ts](../../server/src/worker.ts) | Checks, situations, discovery, change verification, activity log, backup jobs | Results older than 15 minutes count as Unknown; `/api/health` says `degraded` |
| `workflow-runner` | [workflow-runner.ts](../../server/src/workflow-runner.ts) | Runs Workflow Studio workflows | Workflows wait; checks are unaffected |
| `aws-collector` | [aws-collector.ts](../../server/src/aws-collector.ts) | Reads AWS | AWS pages say the collector isn't running |
| `operator` | [operator.ts](../../server/src/operator.ts) | **The only process that changes infrastructure.** Also makes new connections | Nothing changes anywhere; approved operations wait |
| `migrate` | [migrate.ts](../../server/src/migrate.ts) | Applies database migrations, then exits | The others don't start |
| `db` | PostgreSQL 17 | All state | Nothing works |

**Why separate processes?** A slow AWS read, a heavy workflow or a stuck operation can't delay the checks. Each has its own CPU and memory limit. They meet only in the database: a row is the message, so a restart loses nothing.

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

<sub>Source: [processes.mmd](../diagrams/backend/processes.mmd) · [SVG](../diagrams/backend/processes.svg)</sub>
<!-- /diagram -->

## 3. Who talks to whom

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

<sub>Source: [service-communication.mmd](../diagrams/architecture/service-communication.mmd) · [SVG](../diagrams/architecture/service-communication.svg)</sub>
<!-- /diagram -->

| From | To | Protocol | Sign-in | Limits |
|---|---|---|---|---|
| Browser, `opsxctl` | api | HTTP, JSON | Session cookie, `X-OpsX-Request: 1` on writes | 100 kB body (1 MB for reports, 10 MB for attachments) |
| api, worker, workflow-runner | Splunk | HTTPS REST on 8089 | Bearer token of a read-only user | 5 s to connect, 30 s per read, 5 MB per answer, certificate pinned |
| api, worker, operator, workflow-runner | Servers | SSH with a forced command, or SSM `SendCommand` on one document | One key or role per purpose | One command per server at a time, output capped |
| aws-collector | AWS | SDK v3 over HTTPS | Instance role or AssumeRole with external id | At most 3 reads at once, pages limited |
| operator | AWS | SDK v3 over HTTPS | Change role of one tier | Each write sent once |
| api, worker | S3 | Restic and SDK | Role session scoped to one repository | One hour |
| Every process | PostgreSQL | TCP inside the Docker network | Password from `deploy/.env` | 10 connections per process, 15 s per statement |

## 4. Network

<!-- diagram: architecture/network -->
```mermaid
%% Purpose: ports and directions for a network or firewall review. Nothing connects to OpsX from a customer network.
flowchart TB
  pc(["Engineer's computer"])
  subgraph opsxnet["OpsX server"]
    tunnel["SSH or SSM tunnel"]
    nginx["web 127.0.0.1:5180"]
    inner["api 3100 · db 5432<br/>inside the Docker network"]
  end
  subgraph cust["Customer network or VPC"]
    s8089["Splunk management<br/>TCP 8089"]
    ssh["sshd TCP 22"]
    lo["127.0.0.1:8089 on the server<br/>reached through the same SSH"]
  end
  subgraph public["Internet or VPC endpoints"]
    aws443["AWS endpoints<br/>TCP 443"]
    mail["Mail server<br/>587, 465 or 443"]
    gh["GitHub<br/>signed connection files"]
  end
  pc -->|"22 or SSM"| tunnel --> nginx --> inner
  inner -->|"TLS, pinned fingerprint"| s8089
  inner -->|"host key pinned"| ssh --> lo
  inner -->|"TLS"| aws443
  inner -->|"TLS"| mail
  cust -->|"443, only while a person runs the connection command"| gh
  cust -->|"443, backups"| aws443
```

<sub>Source: [network.mmd](../diagrams/architecture/network.mmd) · [SVG](../diagrams/architecture/network.svg)</sub>
<!-- /diagram -->

OpsX listens on `127.0.0.1` by default. People reach it through an SSH or SSM tunnel, or a private network. Don't expose it publicly: there is no second factor (see [security](../security/README.md#12-known-limits)).

## 5. Trust boundaries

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

<sub>Source: [trust-boundaries.mmd](../diagrams/architecture/trust-boundaries.mmd) · [SVG](../diagrams/architecture/trust-boundaries.svg)</sub>
<!-- /diagram -->

The rule at each boundary: the side that holds the data enforces the rule. The browser is never trusted, and neither is OpsX by a customer's server: the program on that server checks paths and hides secrets itself.

## 6. From a fact to a proof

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

<sub>Source: [end-to-end-data-flow.mmd](../diagrams/architecture/end-to-end-data-flow.mmd) · [SVG](../diagrams/architecture/end-to-end-data-flow.svg)</sub>
<!-- /diagram -->

1. **Read.** Splunk, AWS and the agents are read on a schedule or when someone asks.
2. **Normalize.** Vendor field names stop in `connectors/` and `aws/collectors/`. What is stored uses OpsX's own words.
3. **Decide.** A pure function compares an approved expectation with evidence. It answers two questions: the **condition** (Healthy, Degraded, Broken, Unknown) and the **evidence quality** (fresh, stale, empty, integration failed, not configured, never observed).
4. **Explain.** A problem is investigated automatically and grouped with others that share a cause.
5. **Act and verify.** A person approves a change; only fresh evidence closes the problem.
6. **Prove.** Everything lands in a hash-chained log and in signed reports.

## 7. What belongs to what

<!-- diagram: architecture/resource-hierarchy -->
```mermaid
%% Purpose: what belongs to what. Solid: one owner. Dashed: shared or assigned by a person.
flowchart TB
  inst["OpsX installation"]
  cust["Customer"]
  subgraph own["Belongs to one customer"]
    ded["Dedicated Splunk connection"]
    srv["Server"]
    idx["Assigned indexes on a shared Splunk"]
    base["Baseline items"]
    ds["Data sources: index, host, log type"]
    app["Applications on the server"]
    repo["Backup repository per application"]
  end
  subgraph shared["Shared or internal"]
    shsp["Shared Splunk"]
    acc["AWS account<br/>dedicated, shared or internal"]
    res["AWS resource"]
  end
  inst --> cust
  cust --> ded --> ds --> base
  cust --> srv --> app --> repo
  cust -.->|"a person assigns"| idx
  idx -.-> shsp
  inst --> acc --> res
  res -.->|"tag rule, registered server, or dedicated account"| cust
  srv -.->|"EC2 instance id"| res
```

<sub>Source: [resource-hierarchy.mmd](../diagrams/architecture/resource-hierarchy.mmd) · [SVG](../diagrams/architecture/resource-hierarchy.svg)</sub>
<!-- /diagram -->

Every row about a customer carries `customer_id`. A resource without a clear owner is shown as shared, internal or unassigned. OpsX never guesses an owner.

## 8. Modules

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

<sub>Source: [module-dependencies.mmd](../diagrams/architecture/module-dependencies.mmd) · [SVG](../diagrams/architecture/module-dependencies.svg)</sub>
<!-- /diagram -->

Three rules keep the modules apart:

- **Pure logic is separate from I/O.** Files such as `checks.ts`, `situations.ts`, `policy.ts` and `planner.ts` take data and return an answer, so they are tested without a database.
- **New vendors are a connector and a mapping**, never a vendor-specific table or page.
- **Only the operator imports code that writes to infrastructure.**

## 9. Technology and why

| Choice | Why |
|---|---|
| TypeScript everywhere, NestJS, React | One language and shared habits for a small team. [ADR-0001](../decisions/ADR-0001-initial-application-architecture.md) |
| PostgreSQL for everything, including queues | One thing to run, back up and reason about; transactions and triggers enforce rules. [ADR-0002](../decisions/ADR-0002-postgresql-primary-datastore.md) |
| Plain SQL, no ORM | The queries are the logic, and reviewers can read them |
| Rules, not AI, decide health | An answer must be explainable and repeatable. [ADR-0003](../decisions/ADR-0003-deterministic-assurance.md) |
| Fixed programs on servers instead of a general agent | A stolen OpsX can do only what those programs allow. [ADR-0011](../decisions/ADR-0011-splunk-service-control.md), [ADR-0014](../decisions/ADR-0014-splunk-config-explorer.md), [ADR-0015](../decisions/ADR-0015-server-file-explorer.md) |
| Restic for backups | Encrypted, deduplicated, and readable without OpsX. [ADR-0016](../decisions/ADR-0016-server-recovery-packages.md) |
| Docker Compose on one server | Self-hosted and simple. [ADR-0006](../decisions/ADR-0006-self-hosted-organization-neutral-platform.md) |

## 10. Limits of this architecture

- One server. There is no high availability; a second server would need a shared database and one active worker.
- Caches are per process and in memory. A restart empties them.
- The web app is one bundle without code splitting.
