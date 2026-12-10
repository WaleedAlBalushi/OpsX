# Recovery: back up the whole environment, export or retrieve it (ADR-0016, ADR-0026 + amendments 1–2)

**Discover → Select → Save → Schedule → Monitor → Export or Retrieve.** OpsX discovers everything on every connected server,
whatever its customer. Each item is saved **straight from its server to one S3 bucket** with Restic: encrypted,
compressed, deduplicated, incremental. OpsX checks every copy, keeps retention and storage use, prepares any selection
as ordinary files in S3 (**Export to S3**) and gives a command that retrieves any selection onto another machine. OpsX doesn't restore, install or migrate: engineers do, with what it saved.

Home: Infrastructure › **Recovery & Portability** (`/recovery`; `/aws/recovery` leads here). `/recovery/<server>` keeps
one server's discovery details and agent set-up.

## The page

One tree, with a line on top: how many items are saved, S3 use and its estimated cost.

```
Everything (current and future)
├─ Customer A / Customer B …           (a server's customer)
├─ Internal infrastructure             (OpsX itself; servers tagged ownership=internal)
├─ Shared infrastructure               (servers tagged ownership=shared or scope=shared)
└─ Unassigned
   └─ server
      ├─ Applications   ├─ Databases   ├─ Configuration
      ├─ Containers and volumes        └─ Files and directories   (+ Add a folder or file)
```

- **Tick** any level. A ticked parent stays live: what discovery finds inside it later is included. Unticking an item
  under a ticked parent records an exclusion. Partly ticked parents show a dash.
- **Back up now** (engineer and up) and **Save schedule** act on what is ticked; so do *Retrieve* and *Export to S3* (SOC lead, admin).
- Options next to them: *Everything*, *Configuration only* or *Data only*; *Include secrets* (SOC lead or admin, password).
- **Each item has one status**: Not saved, Scheduled, Queued, Saving… (with bytes and rate), Saved, Saved — being checked,
  Saved with gaps, Last backup failed, Out of date. Open it for why, how it is saved, what it holds, what was missing in
  the last backup, schedules, Continue or Stop, and file downloads.
- **Not saved as files** (per server) lists what isn't an item and why: secrets left out, programs that need their own
  tool (MongoDB, Elasticsearch, Kafka…), programs OpsX doesn't recognise (save them through their folders, or add a
  signature in Settings).
- Folded below: **Activity** (queued, running and recent backups; the same data and refresh as the tree), **Exports**, **Schedules**, **History** (every backup with its six results,
  restore tests, deletion), **Settings** (storage and upkeep, recovery keys, discovery, program signatures).

Discovery runs on its own: every server again after 24 hours (`OPSX_DISCOVERY_HOURS`), or now (*Settings › Discover
everything now*). Connecting a server (the connection command) discovers it at once.

## Once

1. **Connect the account and the bucket.** *Add connection* › copy the command › run it in AWS CloudShell. It connects
   the servers, installs or updates the recovery agent (**0.6.0**) and sets up the bucket (stack `OpsX-Backup-Storage`:
   three roles, a bucket policy where only OpsX's upkeep role deletes backup data). OpsX then tests the storage itself.
2. **A recovery key.** An admin clicks *Generate primary recovery key* (made in the browser; only the public half is
   registered). Keep it safe; add a break-glass key held by someone else. Every repository's password and OpsX's master
   key are escrowed in the bucket for these keys.

Nothing else is registered or approved for routine backups.

## What is saved

| Item | Captured | Consistency |
|---|---|---|
| Splunk Enterprise | `$SPLUNK_HOME`, every index folder (also outside it), hot buckets; its own PostgreSQL (Splunk 10) dumped with its own `pg_dumpall`, logging in with the `.pgpass` Splunk keeps beside it; the libraries its tools need (`libpq` in `$SPLUNK_HOME/lib`) found with `ldd` inside the installation; stopped: its files are copied as they are | warm/cold immutable; hot buckets crash-consistent (Splunk repairs them at start) |
| PostgreSQL | `pg_dumpall --globals-only` + `pg_dump -Fc` per database | application-consistent |
| MySQL / MariaDB | `mysqldump --single-transaction --all-databases` | one transaction for InnoDB |
| Compose project / container | compose files, volumes, mounted folders, local images; its databases dumped | volumes crash-consistent |
| Folder or file (found, or added by you) | the files themselves | live copy; unknown programs are named "files only" |
| System settings | systemd units, cron, sysctl, limits, logrotate, profile | live (small) |
| OpsX itself | its database (`pg_dump`), deployment description, the whole environment's description (`ENVIRONMENT.md`, `environment.json`); master key escrowed | application-consistent |

Every backup also stores the server's description, **`SERVER.md`** and `server.json`: OS, packages installed by hand,
services, users, cron, mounts, listening ports, addresses, routes, DNS, firewall rules, and what doesn't carry over.

**Folders are native Restic snapshots** (agent 0.6.0): files keep their paths, owners and permissions, and an unchanged
file is not read again on the next run (Restic's parent snapshot). Only what changed is sent and stored.

**A backup is never called complete if something is missing.** Every file must be read (an unreadable one is named),
every index folder and database dump must be there. A disabled Splunk index (e.g. `splunklogger`) has no folder: "nothing
on disk", not missing. Leaving hot buckets out (*live-no-hot*) makes it incomplete; a stopped copy (*two-pass*) needs
downtime and is approved each time, never scheduled.

**Secrets are left out unless a backup includes them** (SOC lead or admin): TLS and SSH private keys, cloud and
registry credentials, `.pgpass`/`.netrc` in home folders, compose `.env` files, Wazuh keys and `splunk.secret`. Each is
named on its item ("Left out unless a backup includes secrets"), under *Not saved as files*, and in every export's and
retrieval's document. `splunk.secret` matters: Splunk encrypts its stored passwords with it, so a Splunk rebuilt without
it needs those passwords entered again. Programs that need their own tool (MongoDB, Elasticsearch, Kafka…) and programs
OpsX doesn't recognise are listed there too, with what to do.

**Nothing is stored twice:** a folder discovery finds inside another found folder isn't a separate item (the outer one
holds it); a folder's backup leaves out applications and compose projects inside it, which are saved as their own items
(databases dumped). Folders you add by hand are kept as you chose. Services' settings files (`EnvironmentFile`, such as
`/etc/environment`) are saved with the system settings.

Never captured: `/proc /sys /dev /run`, caches, OpsX's own agent folders (`/home/opsx-*`, `/var/lib/opsx-*`,
`/usr/local/lib/opsx`), `/opt/containerd`, network configuration files, `fstab`, machine-id, SSH host keys.

## Schedules

Tick, then **Save schedule**: daily, weekly or monthly at given times, or every N hours; a time zone; keep N copies.
- Saved by an engineer, **active at once**. With secrets: a SOC lead or admin, password once.
- It covers what is ticked **now and later**: a new server in a ticked group, a new folder on a ticked server.
- **Run now, edit, pause, resume, remove** (removing keeps the backups).
- One backup per server at a time, at most `OPSX_BACKUP_CONCURRENCY` (default 3) at once; nothing queued twice.
- Failed runs are retried with a growing wait; an interrupted run resumes. After the last retry a notice goes to Slack
  and the audit log.
- **Retention never removes the last usable copy.** Only complete, checked copies count; a manual backup is never
  removed by a schedule's retention.

## Checking, storage and cost

After each backup OpsX checks the copy in S3 without reading everything back through itself:
- database dumps and documents up to 1 GiB: read back, SHA-256 compared;
- folders and larger files: Restic's listing of the snapshot, every file and byte counted.

Daily upkeep, one repository at a time, never while a backup writes to it: prune what was forgotten, Restic's `check`
re-reading a rotating 1/30 of the data (so every byte is re-read each month), and the size S3 reports (**measured**,
what is billed). **Estimated** cost = measured × $0.023/GB-month (no requests or downloads).

## Export to S3

Tick anything (an item, a server, a customer, everything, OpsX itself) › **Export to S3** (SOC lead or admin, password)
› *newest usable backup* or *as of a date and time* › keep it 1–30 days › **Check what it holds** › **Prepare the export**.
The check lists each item's backup, what is incomplete (with the missing part) and what has no backup; nothing incomplete
is ever presented as complete.

OpsX reads the saved backups (nothing is backed up again; the repositories are only read) and writes a folder of ordinary
files to `s3://<bucket>/exports/<date>-<id>/`:

```
README.txt                     plain: how to use it without OpsX
SHA256SUMS                     plain: SHA-256 of every encrypted file
ENVIRONMENT.md.age             every server and item, backup dates, gaps, what isn't included and why, how to use each file
manifest.json.age              the same as data (versions, paths, checksums)
CHECKSUMS.sha256.age           SHA-256 of every decrypted file
<customer or group>/<server>/SERVER.md.age, server.json.age
<customer or group>/<server>/<Applications|Databases|Configurations|Containers-and-volumes|Files-and-directories>/<item>/
    <part>.tar.gz.age          a folder snapshot: original paths, owners, permissions (tar -xpzf as root)
    postgresql.<db>.dump.age   a database dump (pg_restore); MySQL/MariaDB dumps (mysql < file); Splunk's own PostgreSQL (psql -f)
    APPLICATION.md.age, manifest.json.age
```

- **How it runs:** in the OpsX worker, one export at a time, item by item: Restic dump → gzip (folders) → age (to your
  recovery keys) → S3 multipart upload, then each object is read back and its SHA-256 compared. Nothing is stored on
  OpsX's disk (memory holds one 64 MiB part); data goes S3 → OpsX → S3 inside the Region (AWS doesn't charge data
  transfer between EC2 and S3 in the same Region; S3 request charges apply). Sessions renew themselves, so large exports aren't limited
  to an hour. Interrupted (OpsX restarted): it continues by itself at the first unfinished item (three attempts), or with
  *Continue*. *Stop* and *Delete* (password) are under Exports.
- **Storage:** an export is extra storage (shown apart: "exports … more"). OpsX deletes it when it expires; the bucket's
  rule deletes anything under `exports/` after 30 days at the latest. Exports are never made automatically.
- **Getting it:** *Get it* › your own AWS access: `aws s3 sync s3://<bucket>/exports/<name>/ <name>/` and README.txt; or a
  command for any Linux or macOS machine (curl and `age`) that downloads with links valid for an hour, checks, decrypts
  with `OPSX_RECOVERY_KEY=/path/to/recovery.key` and checks the content again. Run a new command to continue after an hour.

## Retrieve

Tick an item, an application, a server or everything › **Retrieve** (SOC lead or admin, password) › Linux or
Windows › copy the command, run it on the machine that needs the content. It:
- downloads Restic (pinned SHA-256);
- fetches the newest usable copy of each item straight from S3, with read-only one-hour sessions;
- writes `opsx-retrieval/<server>/<item>/`: folders at their original paths, dumps and `APPLICATION.md`/`SERVER.md` on top;
- checks every dump's SHA-256, restores folders with `--verify`, marks each finished item;
- writes `RETRIEVAL.md`: what was saved and when, gaps and why, what was selected but not saved (secrets included).

**Sessions last one hour** (AWS's limit for sessions OpsX makes from its own role). If they expire mid-way the command
stops and says so: make a new command (same selection) and run it in the same folder; finished items are skipped. For a
very large move, Export to S3 plus your own AWS access has no time limit. Small files (and folders up to 2 GiB, as one
`.tar`) can also be downloaded from an item's details.

## OpsX itself

An item under *Internal infrastructure*, ticked and scheduled like any other. It is saved to
`repos/00000000-0000-0000-0000-000000000000/<installation id>/opsx-self/`; the master key is escrowed as
`escrow/00000000-…/<installation id>/opsx-master-key.age`.

### Rebuild OpsX on a new server (OpsX gone)

```bash
age -d -i recovery.key opsx-master-key.age      # → OPSX_MASTER_KEY
age -d -i recovery.key opsx-self.age            # → the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/00000000-0000-0000-0000-000000000000/<installation id>/opsx-self RESTIC_PASSWORD=<password>
restic dump --path /opsx-deployment.json latest /opsx-deployment.json   # version and migrations
restic dump --path /ENVIRONMENT.md latest /ENVIRONMENT.md               # every server and where its backups are
restic dump --path /opsx-db.dump latest /opsx-db.dump > opsx-db.dump
git checkout <that version>; cli/opsxctl init     # then put OPSX_MASTER_KEY in deploy/.env
cli/opsxctl start
docker compose -p opsx-v2 exec -T db pg_restore --clean --if-exists -U opsx -d opsx < opsx-db.dump
cli/opsxctl restart
```

## Security in short

| Action | Who | Extra |
|---|---|---|
| Back up now, save/edit/pause/run a schedule, add a path | engineer and up | — |
| Include secrets | SOC lead, admin | password |
| Downtime (two-pass) | approved by another SOC lead or admin, each time | never scheduled |
| Download, retrieve, export, get or delete an export | SOC lead, admin | password |
| Delete a backup | admin | password |

- **No stored keys:** a backup gets a one-hour writer session for one item's folder (`repos/<customer>/<server>/<item>/`),
  renewed while it runs; it can't delete backups.
- **Sealed secrets:** sessions and passwords reach a server encrypted to that server's own key.
- **Agent limits:** it runs only plans signed by OpsX, writes only to the bucket its `recovery.conf` names, and runs
  Splunk's PostgreSQL tools only from inside that Splunk installation.
- **Customer isolation:** accounts limited to some customers can't open Recovery; every query is filtered too.
- Everything is audited.

## Without OpsX

```bash
age -d -i recovery.key <item>.age                       # the repository's password (escrow/<customer>/<server>/)
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<item> RESTIC_PASSWORD=<password>
restic snapshots --tag opsx-job=<backup id>             # each part of a backup is one snapshot
restic restore <snapshot> --target .                    # then pg_restore, mysql < dump.sql, …
```

## Older backups

Backups made by agent 0.5.0 and earlier (folders as `.tar` inside a snapshot) stay listed, retrievable and deletable.
Backups from before S3 (format `opsx-recovery/1`) stay listed and can be downloaded or deleted.

## Troubleshooting

| Message | Do |
|---|---|
| Agent 0.6.x: run OpsX's connection command once to update it to 0.7.0 | Run the connection command once |
| Splunk's PostgreSQL: its programs can't load libpq.so.5 … isn't inside /opt/splunk either | The library is missing from the installation (damaged or partial install); back up in maintenance meanwhile. Agent 0.7.0 finds it inside the installation by itself. |
| Splunk's PostgreSQL: not dumped: no local login was accepted (.pgpass…) | Check `.pgpass` beside Splunk's PostgreSQL data, or back up Splunk in maintenance (two-pass) |
| enabled in Splunk, but its folder … doesn't exist | An unmounted disk or a wrong path in `indexes.conf` |
| every file read: N file(s) couldn't be read | Named in the details; usually permissions or files removed while copying |
| already queued or running | Nothing to do: it is being saved |
| Another task held the repository | Nothing to do: checked again later |
| A backup waited for the repository's lock | OpsX's upkeep (forget, prune) held it; backups wait up to 3 minutes, and retention never runs while a backup writes |
| couldn't download Restic from github.com | The server needs HTTPS to github.com once (pinned SHA-256) |

After editing `deploy/recovery/*`, run `deploy/splunk-control/bundle.sh`, then:
- `deploy/recovery/test-s3.sh`: the agent against an S3 gateway (native folder snapshots, incremental runs, sealed
  secrets, renewal, interruption, Splunk, Splunk's PostgreSQL via `.pgpass`, MariaDB, SERVER.md);
- `deploy/recovery/test-opsx-flow.sh`: everything through a throwaway OpsX (selection, back up now, queue and Activity,
  schedules and new items, retention, retrieval and its continuation on another machine, Export to S3 with download and
  decryption on another machine, expiry and deletion, OpsX itself, isolation).
