# Recovery: protect the whole environment, prepare a move (ADR-0016, ADR-0026)

OpsX discovers **everything** on every connected server, whatever its customer: applications, databases, containers,
compose projects, volumes, services, programs it doesn't recognise, folders, disks, settings, and OpsX itself. Each
resource is backed up **straight from its server to one S3 bucket** with Restic: encrypted, compressed, deduplicated.
OpsX verifies every backup by reading it back, keeps retention and storage use, and prepares a **manifest** for moving
the environment to another provider. OpsX doesn't restore, install or migrate: engineers do, with what OpsX prepared.

Home: Infrastructure › **Recovery & Portability** (`/recovery`), the one recovery page (`/aws/recovery` leads here).

**Six sections, one environment selector.** The selector (top right) chooses what every section looks at: the whole
environment, one customer, servers without a customer, or one environment label (lab, production…). It is kept in the
address (`?scope=`), as is the section (`?tab=`), so a link shows the same view.

| Section | What it holds |
|---|---|
| **Overview** | Protection numbers; priority actions (the worst few, grouped by reason; the rest one click away); one line per server; the set-up checklist (storage, keys, a policy, OpsX itself, discovery, agents) |
| **Resources** | Everything discovered, grouped by server, resource type, protection, or customer and environment; groups closed by default. Show *needs attention*, *everything that can be backed up*, or *everything* (also servers, disks, secrets). Open a resource for its data, settings, method, what a move needs, dependencies and limits; *Back up now* where it applies |
| **Policies** | The policies covering this environment: approve, run now, pause, resume, **edit**, remove; what each covers now and what it doesn't (with the reason); *New policy* starts with the selected environment as its scope |
| **Backups** | *Requests and progress* (approvals, live progress, continue, cancel; finished ones folded) and *History* (filter problems or verified, search). Open a backup for its six results, each failed check with its reason, verification, download, retrieval command and restore tests |
| **Migration** | Three steps: destination; readiness (how many parts have a usable backup, what blocks the rest by reason, what the destination needs); the manifest for the selected environment, and earlier manifests to download |
| **Settings** | Storage (use, upkeep, problems), recovery keys, discovery (*Discover everything now*, every server's agent set-up and discovery), program signatures, the security rules in force |

## Once

1. **Connect the account and the bucket.** *Add connection* › copy the command › run it in AWS CloudShell. It connects
   the servers, installs or updates the recovery agent (0.5.0) and sets up the backup bucket (stack `OpsX-Backup-Storage`:
   three roles, OpsX's right to use them, a bucket policy where only OpsX's upkeep role deletes backup data, lifecycle
   rules). OpsX then tests the storage itself: roles, customer isolation, deletion protection, Restic.
2. **Recovery keys.** An admin clicks **Generate primary recovery key** (made in the browser, age X25519; only the public
   half is registered). Keep two copies apart and make a **break-glass** key held by someone else. Every repository's
   password and OpsX's master key are escrowed in the bucket for these keys.
3. **A policy.** For example *The whole environment, daily 02:00, keep 7*. Another SOC lead or admin approves it once.

Discovery runs on its own: every server again after 24 hours (`OPSX_DISCOVERY_HOURS`), or now with **Discover everything
now**. What appeared or disappeared since the last discovery is recorded and shown per server.

## Protection

**Protection is decided from real backups only:**

| State | Means |
|---|---|
| Protected | A complete, verified backup, under an active policy, not older than twice the policy's interval |
| At risk | A good backup exists, but no active policy keeps it current, or it is too old |
| Partly protected | The newest backup is incomplete (the part and the reason are named), or not verified yet |
| Last backup failed | The newest run failed: its error is shown; the policy retries |
| Not protected | No backup and no policy yet |
| Needs another method | A live copy isn't consistent (MongoDB, Elasticsearch, Kafka, …): use its own tool or a maintenance backup |
| Left out (secret) | Keys and credentials are never in a backup unless approved for that backup |
| Described, not backed up | Servers, disks and registry images: rebuilt on the destination from the manifest |

**Recognising programs is data.** Built-in signatures plus your own (*Settings › How OpsX recognises programs*: a
program path, container image or systemd unit pattern; its data folders; whether a live copy is safe). A program nothing
matches is still listed as *not recognised*, with its working folder offered as a file backup.

## Targets and methods

A backup runs per **target** on one server. Every resource names the target that covers it.

| Target | Captured | Consistency |
|---|---|---|
| Splunk Enterprise | `$SPLUNK_HOME` and every index folder (also outside it); its own PostgreSQL (Splunk 10) dumped with its own `pg_dumpall` | warm/cold buckets immutable; **hot buckets included**, copied live (crash-consistent: Splunk repairs them at start) |
| PostgreSQL | `pg_dumpall --globals-only` + `pg_dump -Fc` per database | application-consistent |
| MySQL / MariaDB | `mysqldump --single-transaction --all-databases` (root over the socket; in a container with its own root password) | one transaction for InnoDB |
| Compose project / container | compose files, volumes, folders mounted into the containers, local images; its databases dumped | volumes copied live (crash-consistent) |
| Folder | tar | live copy |
| System settings | systemd units, cron, sysctl, limits, logrotate, profile | live (small) |
| OpsX itself | its database (`pg_dump`), a deployment description; master key escrowed | application-consistent |

**Types:** *Complete*, *Configuration only* or *Data only*. For Splunk, configuration is `$SPLUNK_HOME/etc`. Data is
`$SPLUNK_HOME/var` plus every index folder outside it, and its PostgreSQL. Other targets get the complete backup, and the
plan says so.

**A backup is never called complete if something is missing.** Each part is checked on the server: every index folder,
hot buckets, every database dump, every volume and mounted folder. A disabled Splunk index (e.g. `splunklogger`) has no
folder: "nothing on disk", not missing. An enabled index without its folder is reported missing. Leaving hot buckets out
(*live-no-hot*) makes the backup incomplete. A stopped copy (*two-pass*) is a maintenance option, approved each time.

## Six results per backup

Each backup shows six results separately; none implies another:

1. **Run finished**
2. **Data stored** (S3)
3. **Complete** (with each missing part and why)
4. **Integrity verified** (read back from S3, SHA-256)
5. **Restore tested** (an engineer restored it on a separate machine and recorded it: *Record a restore test*)
6. **Migration requirements** (architecture, versions)

## Policies

A policy has a **scope**:
- one server, chosen servers, a customer, servers without a customer, the whole environment, or OpsX itself;
- optionally also the discovered folders.

It has a **schedule**: every N hours, daily, weekly or monthly, at given times, in a time zone. It also has **retention**
(keep N usable backups per target) and **retries** (0–5, with a growing wait; an interrupted run resumes).

- **Approval:** another SOC lead or admin approves a policy once, with their password. That approval covers every routine
  run of everything in its scope, also what discovery finds later. Changing the scope or the type needs a new approval.
- **Each run** takes the newest discovery. New eligible resources are backed up; anything needing more (secrets,
  downtime) waits for its own approval and is listed under *Not covered*, with the reason.
- **Back up now** on a target a policy covers starts at once.
- **Queue:** one backup per server at a time, at most `OPSX_BACKUP_CONCURRENCY` (default 3) at once.
- **Pause, resume, run now, remove** (removing keeps the backups).
- **Retention never removes the last usable backup.** Only complete and verified backups count, so failed or incomplete
  newer runs never push out the last good one.
- **Failures:** after the last retry a notice goes to the Slack connections and the audit log.

## Storage and cost

**Measured** is the size S3 reports for each repository's objects (what is billed). It is measured after each backup and
in the daily upkeep. **Estimated** cost is that size × S3 Standard ($0.023/GB-month); requests and downloads aren't
included.

Upkeep, one repository at a time and never while a backup writes to it:
- prune what was forgotten;
- Restic's `check`;
- the size.

A failed check names the reason and an action. Examples: a lock from another task (tried again later, not a failure);
S3 refused (run the storage test); damaged data (back up again, then check).

## OpsX itself

*Back up OpsX now* (admin), or a policy with scope *OpsX itself*. The worker dumps OpsX's database into
`repos/00000000-0000-0000-0000-000000000000/<installation id>/opsx-self/`, with a deployment description (version,
migrations, setting names, storage, recovery keys). It also escrows the master key as
`escrow/00000000-…/<installation id>/opsx-master-key.age`.

### Rebuild OpsX on a new server (OpsX gone)

```bash
age -d -i recovery.key opsx-master-key.age      # → OPSX_MASTER_KEY
age -d -i recovery.key opsx-self.age            # → the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/00000000-0000-0000-0000-000000000000/<installation id>/opsx-self RESTIC_PASSWORD=<password>
restic dump --path /opsx-deployment.json latest /opsx-deployment.json   # version and migrations
restic dump --path /opsx-db.dump latest /opsx-db.dump > opsx-db.dump
git checkout <that version>; cli/opsxctl init     # then put OPSX_MASTER_KEY in deploy/.env
cli/opsxctl start
docker compose -p opsx-v2 exec -T db pg_restore --clean --if-exists -U opsx -d opsx < opsx-db.dump
cli/opsxctl restart
```

## Prepare a move (environment manifest)

*Make manifest* (SOC lead or admin), with a destination: another AWS account, Azure, Google Cloud, on-premises, other.
The manifest holds:
- every server: OS, architecture, CPU, memory, disks, listening ports, firewall, users;
- every resource: versions, dependencies, needs, limits;
- the backup that holds each part, by repository and snapshot (no data copied again);
- cloud resources as reference (instances, volumes, network, security groups, roles);
- destination requirements, what isn't included and why, and restore steps per kind.

It is stored encrypted in OpsX's own repository and can be downloaded as Markdown or JSON. Large data is never downloaded
to your computer: each part is fetched from S3 to the destination with a retrieval command.

## Security in short

- **No stored keys:** OpsX holds no permanent AWS keys. A backup gets a one-hour writer session for one target's folder
  (`repos/<customer>/<server>/<target>/`), tagged with the customer and server. It is renewed every 40 minutes while it
  runs. Backup sessions can't delete backups.
- **Sealed secrets:** sessions and passwords reach a server encrypted to that server's own key (SSM history holds
  ciphertext only).
- **Agent limits:** the agent runs only plans signed by OpsX, sends only to the bucket its `recovery.conf` names, and
  runs Splunk's PostgreSQL tools only from inside that Splunk installation.
- **Customer isolation:** accounts limited to some customers can't open Recovery at all (the platform's rule for pages not
  yet opened to limited accounts). Behind that, every Recovery query is filtered to the user's customers too, so opening
  it later shows only their servers, backups, policies and manifests, never OpsX's own.
- **Permissions:** downloads, retrieval commands, deletions and policy approvals need a SOC lead or admin (deletion: an
  admin), plus the password again. Everything is audited.

## Without OpsX

The bucket holds everything:
- `repos/…`: the repositories;
- `escrow/…`: each repository's password and OpsX's master key, for the recovery keys.

With your own AWS access and a recovery key:

```bash
age -d -i opsx-recovery-key-primary.key <target>.age     # the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<target> RESTIC_PASSWORD=<password>
restic snapshots --tag opsx-job=<backup id>                # each file of a backup is one snapshot
restic restore <snapshot> --target .                       # then: tar -xf, pg_restore, mysql < dump.sql, …
```

Each backup's `APPLICATION.md` lists its contents, versions, formats and completeness results.

Never captured: `/proc /sys /dev /run`, caches, network configuration, `fstab`, machine-id, cloud agents, SSH host keys.
Clusters (Splunk indexer clusters) are out of scope.

## Older packages

Backups made before S3 (format `opsx-recovery/1`) stay listed and can be downloaded or deleted; no new ones are made.

## Troubleshooting

| Message | Do |
|---|---|
| Agent 0.4.x: version 0.5.0 discovers programs, services and databases more fully | Run the connection command once more |
| Splunk's PostgreSQL: not dumped: no local login was accepted | Allow a local socket login for its owner, or back up Splunk in maintenance (two-pass) |
| enabled in Splunk, but its folder … doesn't exist | An unmounted disk or a wrong path in `indexes.conf`; fix it, then back up again |
| Not covered: needs downtime | A maintenance backup is approved separately each time |
| Another task held the repository | Nothing to do: checked again when no backup runs |
| couldn't download Restic from github.com | The server needs HTTPS to github.com once (pinned SHA-256) |
| A backup is already running or queued on this server | One at a time; it starts after |

After editing `deploy/recovery/*`, run `deploy/splunk-control/bundle.sh`. Then run:
- `deploy/recovery/test-s3.sh`: the agent against an S3 gateway (sealed secrets, renewal, interruption, Splunk indexes,
  hot buckets, Splunk's PostgreSQL, MariaDB);
- `deploy/recovery/test-opsx-flow.sh`: everything through a throwaway OpsX (policies, scope, retention, OpsX itself,
  manifest, isolation).
