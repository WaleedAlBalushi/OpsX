# Recovery & Portability

How OpsX backs up servers and applications, proves the copies, and how they are used without OpsX. Daily use: [the recovery runbook](../operations/recovery.md). Getting data back without OpsX: [independent-recovery.md](independent-recovery.md). Decisions: [ADR-0016](../decisions/ADR-0016-server-recovery-packages.md), [ADR-0026](../decisions/ADR-0026-environment-recovery.md).

> **What is proven:** backups are made, checked and readable without OpsX, tested with throwaway systems. **What isn't:** moving a complete environment to another place and running it there. That is a separate test phase.

## 1. Who does what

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

<sub>Source: [backup-architecture.mmd](../diagrams/recovery/backup-architecture.mmd) · [SVG](../diagrams/recovery/backup-architecture.svg)</sub>
<!-- /diagram -->

OpsX decides *what*, *when* and *where*. The data goes from the server to S3 and never through OpsX, except while a dump is read back to check it.

## 2. Discovery

The agent lists and measures; it changes nothing. OpsX turns the inventory into items: applications, databases, configuration, containers and volumes, folders ([resources.ts](../../server/src/recovery/resources.ts)). Programs are recognised by **signatures**, built in or added by an admin. Something that isn't recognised is still listed, as files only, with what is missing.

It runs every 24 hours (`OPSX_DISCOVERY_HOURS`) and when asked. What appeared or disappeared is recorded.

## 3. A backup, step by step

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

<sub>Source: [backup-execution.mmd](../diagrams/recovery/backup-execution.mmd) · [SVG](../diagrams/recovery/backup-execution.svg)</sub>
<!-- /diagram -->

| Application | Method | Consistency |
|---|---|---|
| PostgreSQL | `pg_dumpall --globals-only`, `pg_dump -Fc` per database | The application's own |
| MySQL, MariaDB | `mysqldump --single-transaction` | One transaction (InnoDB) |
| Splunk | Home and every index folder; Splunk's own PostgreSQL dumped | Closed buckets can't change; hot buckets as after a crash |
| Docker project | Compose files, volumes, mounts, local images; its databases dumped | Volumes as after a crash |
| Wazuh, nginx, Redis and others | Data and configuration by signature | Per signature, stated on the item |
| Folders, system settings | The files | Live copy |
| OpsX itself | `pg_dump`, the deployment, a description of the environment | The application's own |

With every backup go `SERVER.md` (system, packages, users, cron, mounts, ports, firewall) and `APPLICATION.md` (what it is, how to bring it back).

**The plan is deterministic** ([planner.ts](../../server/src/recovery/planner.ts)), signed with OpsX's key and checked by the agent. Its secrets are encrypted to that server's own key, so the SSM history holds only ciphertext.

## 4. Restic and S3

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

<sub>Source: [restic-s3.mmd](../diagrams/recovery/restic-s3.mmd) · [SVG](../diagrams/recovery/restic-s3.svg)</sub>
<!-- /diagram -->

- **Incremental:** only new chunks are sent. An unchanged file isn't read again.
- **Deduplicated** within a repository. There is one repository per server and application, so one customer's data is never mixed with another's.
- **Compressed**, then encrypted on the server.
- **Restic 0.19.1** is pinned by SHA-256.
- **Path:** `repos/<customer>/<server>/<application>/`. Names are ids; `ENVIRONMENT.md` in OpsX's own backup translates them.

**What it costs.** OpsX measures all object versions in the bucket and multiplies by the S3 Standard price. Requests and downloads aren't included, and the page says so.

## 5. Schedules and retention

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

<sub>Source: [scheduling-retention.mmd](../diagrams/recovery/scheduling-retention.mmd) · [SVG](../diagrams/recovery/scheduling-retention.svg)</sub>
<!-- /diagram -->

- A schedule is hourly, daily, weekly or monthly in a time zone. A time that doesn't exist on the day of a clock change runs an hour later; one that occurs twice runs once.
- The selection stays live: a new application under a ticked server is included.
- **Only complete and verified backups count.** So a row of failures can never push out the last good copy.
- Deleted data is freed by the next prune; with versioning, S3 keeps replaced objects 30 more days.

## 6. Encryption and recovery keys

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

<sub>Source: [recovery-keys.mmd](../diagrams/recovery/recovery-keys.mmd) · [SVG](../diagrams/recovery/recovery-keys.svg)</sub>
<!-- /diagram -->

- The private key is made in the browser ([agekey.ts](../../web/src/lib/agekey.ts)) or with `age-keygen`. **OpsX never sees it.**
- At least one primary key must exist before a backup runs. Add a second one, kept by someone else.
- Losing every private key *and* OpsX's database means the backups can't be opened.

## 7. Verification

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

<sub>Source: [repository-verification.mmd](../diagrams/recovery/repository-verification.mmd) · [SVG](../diagrams/recovery/repository-verification.svg)</sub>
<!-- /diagram -->

| Level | How |
|---|---|
| Complete | The agent compares the plan with what it stored. One unreadable file makes it incomplete, and it is named |
| Verified | Dumps and documents up to 1 GiB are read back from S3 and their SHA-256 compared; for folders, Restic's listing is compared file by file |
| Structure | Daily `restic check`, re-reading 1/30 of the data each day |
| Restored | A person restores and records the result |

An item is **Protected** only with a complete, verified, recent backup under an active schedule. A good backup without a schedule is *At risk*.

## 8. S3 rights

| Role | Can | Can't |
|---|---|---|
| Writer (server, 1 h) | Add to one application's repository | Delete anything but Restic's locks; reach another folder |
| Reader (OpsX, retrieval) | Read one repository | Write |
| Maintainer (OpsX) | Create, forget, prune, check, narrowed to one repository per session | Delete object versions |

So a compromised server can't destroy its own backups. *Settings › Backup storage › Test again* proves these rules against the real bucket.

## 9. Portability

<!-- diagram: recovery/portability -->
```mermaid
%% Purpose: what a backup carries to another place, what it only describes, and what it leaves out.
flowchart LR
  subgraph yes["In the backup"]
    a["Application data and dumps"]
    b["Configuration files"]
    c["Compose files, volumes"]
    d["System settings: units, cron, limits"]
  end
  subgraph ref["Described, to rebuild"]
    e["Server size, disks, packages"]
    f["Network: groups, routes, DNS"]
    g["Cloud resources"]
  end
  subgraph no["Left out, and named"]
    h["Private keys, certificates,<br/>secret files"]
    i["Licences"]
    j["Cloud-only services"]
  end
  new["New environment"]
  yes -->|"restic restore"| new
  ref -->|"SERVER.md, templates"| new
  no -->|"a person provides"| new
```

<sub>Source: [portability.mmd](../diagrams/recovery/portability.mmd) · [SVG](../diagrams/recovery/portability.svg)</sub>
<!-- /diagram -->

Left out on purpose unless a SOC lead or admin includes them: private keys, certificates, credential files, `splunk.secret`. Each one is named, so nobody finds out too late.

## 10. When it fails

| Failure | What happens |
|---|---|
| The server is unreachable | Retried with a growing wait, then one notice |
| The connection breaks half-way | The job is *interrupted* and continues; parts in S3 aren't sent again |
| The session ends | Renewed after 40 minutes, while it runs |
| A dump fails | The backup is stored but **incomplete**; it never counts as usable |
| OpsX restarts | The agent goes on; OpsX asks it for the state |
| A lock is held | Waits up to 3 minutes |

## 11. Limits

- Linux servers. Windows is monitored, not backed up.
- MongoDB, Elasticsearch and Kafka need their own tools; they are listed as files only.
- One bucket, in OpsX's own AWS account.
- Restores are done by people; OpsX records them.
- A complete move to another environment hasn't been tested.
