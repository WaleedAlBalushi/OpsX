# Recovery: back up the whole environment, see what it costs (ADR-0016, ADR-0026 + amendments 1–3)

**Discover → Select → Save → Schedule → Monitor.** OpsX discovers everything on every connected server, whatever its
customer. Each item is saved **straight from its server to one S3 bucket** with Restic: encrypted, compressed,
deduplicated, incremental. OpsX checks every copy, keeps retention and measures storage use. OpsX doesn't restore,
install or migrate: engineers do, with AWS, Restic and the recovery key (*Without OpsX*, below). Moving a whole environment
onto new servers hasn't been tested yet.

Home: Infrastructure › **Recovery & Portability** (`/recovery`; `/aws/recovery` leads here). `/recovery/<server>` keeps
one server's discovery details and agent set-up.

## The page

On top: items protected, what S3 holds (measured) and its monthly estimate, the last successful backup, schedules. Then
five views (`?view=`), no stacked folds:

- **Environment**: one card per customer, *Shared infrastructure* and *Internal infrastructure* (OpsX itself and
  servers tagged ownership=internal), each with a protection bar (backed up, saving, needing attention, not backed up),
  its S3 use and cost, and its last backup. Opening a card (`?group=`) shows what is **not protected yet** first, then
  every server as a card: its items grouped by kind (applications, databases, configuration, containers, files), each
  with its status, its size on the server and in S3; *Not saved as files* and *Add a folder or file* at the bottom.
  - **Tick** a card, a server or single items. A ticked parent stays live: what discovery finds inside it later is
    included. Unticking an item under a ticked parent records an exclusion.
  - **Back up now** and **Save schedule** act on what is ticked; **Back up everything now** on everything. Options:
    *Everything*, *Configuration only* or *Data only*; *Include secrets* (SOC lead or admin, password). *Send to
    manager* proposes the backup with what is ticked.
  - **Each item has one status**: Not saved, Scheduled, Queued, Saving… (with bytes), Saved, Saved — being checked,
    Saved with gaps, Last backup failed, Out of date. Open it for why, how it is saved, what it holds, what was missing
    in the last backup, schedules, Continue or Stop.
- **Storage** (`GET /api/recovery/storage/breakdown`): what the bucket holds per repository, measured over all object
  versions (the physical, deduplicated and compressed size, so nothing is counted twice); by customer (select one) and
  by server and application, with Restic's own data size, the original size of the newest complete backup, the number
  of backups and the newest complete one; growth from one measurement a day (`backup_storage_samples`, history starts at
  the first measurement, nothing estimated backwards); versions and retention (each schedule's *keep*, 30-day older
  versions, 1-day leftovers).
- **Schedules**: list, Run now, Edit, Pause or Resume, Remove (its backups stay).
- **Activity & history**: running and recent backups; every backup with its results, files and SHA-256, integrity,
  restore tests, hold and deletion.
- **Settings**: storage and upkeep, recovery keys, discovery, program signatures.

Retrieve and file downloads are no longer in the page. The API keeps them (`POST /recovery/retrieve`,
`/recovery/packages/:id/retrieve|download`, SOC lead or admin with password) for scripted use; recovering is done with
AWS, Restic and the recovery key.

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
downtime, and OpsX 3.2.0 doesn't start one: *Back up now* and schedules skip such an item as "needs downtime".

**Secrets are left out unless a backup includes them** (SOC lead or admin): TLS and SSH private keys, cloud and
registry credentials, `.pgpass`/`.netrc` in home folders, compose `.env` files, Wazuh keys and `splunk.secret`. Each is
named on its item ("Left out unless a backup includes secrets"), under *Not saved as files*, and in every retrieval's
RETRIEVAL.md. `splunk.secret` matters: Splunk encrypts its stored passwords with it, so a Splunk rebuilt without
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
- Failed runs are retried with a growing wait; an interrupted run resumes. After the last retry a notice is emailed to the SOC leads and admins
  and the audit log.
- **Retention: keep N copies per item** (default 7). Only complete, checked copies count, so failed or incomplete newer
  runs never push out the last good one, and the last usable copy is never removed. Copies made with *Back up now* are
  kept until deleted by hand (History): someone made them on purpose. Retention never runs in a repository a backup is
  writing to; the hourly sweep does it later.
- **Snapshots are not backups:** one backup of an item is several Restic snapshots, one per part (each folder, each
  database dump, APPLICATION.md, manifest.json, SERVER.md, server.json). Seven backups of an application are therefore
  35–50 snapshots in its repository; that is expected.
- **Leftovers of runs that never became a backup** (failed or cancelled after sending some parts) are forgotten by the
  daily upkeep a day later, and pruned. Snapshots of kept, running, interrupted or unknown runs are never touched.

## Checking, storage and cost

After each backup OpsX checks the copy in S3 without reading everything back through itself:
- database dumps and documents up to 1 GiB: read back, SHA-256 compared;
- folders and larger files: Restic's listing of the snapshot, every file and byte counted.

Daily upkeep, one repository at a time, never while a backup writes to it: prune what was forgotten, Restic's `check`
re-reading a rotating 1/30 of the data (so every byte is re-read each month), and the size S3 reports (**measured**,
what is billed). **Estimated** cost = measured × $0.023/GB-month (no requests or downloads).

## Retrieve (API only since 11 Dec)

Not in the page any more. `POST /api/recovery/retrieve` (SOC lead or admin, password; selection as the page sends it)
returns a Linux or Windows command to run on the machine that needs the content. It:
- downloads Restic (pinned SHA-256);
- fetches the newest usable copy of each item straight from S3, with read-only one-hour sessions;
- writes `opsx-retrieval/<server>/<item>/`: folders at their original paths, dumps and `APPLICATION.md`/`SERVER.md` on top;
- checks every dump's SHA-256, restores folders with `--verify`, marks each finished item;
- writes `RETRIEVAL.md`: what was saved and when, gaps and why, what was selected but not saved (secrets included).

**Sessions last one hour** (AWS's limit for sessions OpsX makes from its own role). If they expire mid-way the command
stops and says so: make a new command (same selection) and run it in the same folder; finished items are skipped. With your own
AWS access and a recovery key, Restic has no time limit (*Without OpsX*).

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
| Downtime (two-pass) | not started in 3.2.0: skipped as "needs downtime" | never scheduled |
| Download, retrieve (API only) | SOC lead, admin | password |
| Remove a repository no longer used (after OpsX's proof) | admin | password |
| Delete a backup | admin | password |

- **No stored keys:** a backup gets a one-hour writer session for one item's folder (`repos/<customer>/<server>/<item>/`),
  tagged with its customer and server (AWS refuses a session without them and any folder outside them), renewed while it
  runs. It can't delete backups, only Restic's lock files.
- **A compromised server can't destroy backups:** its sessions write only into its own items' folders and can't delete;
  with versioning on, an object it overwrites keeps its earlier version for 30 days (Restic's check finds the damage; the
  earlier version brings the data back). It never gets another server's or another customer's session.
- **OpsX's upkeep role is narrowed per task:** each upkeep session (create, forget, prune, check, measure, escrow) reaches
  one repository and its escrowed password only. Nobody, OpsX included, can delete an object's versions by a request: only
  the bucket's lifecycle rule removes older versions, after 30 days. OpsX's roles can't change the bucket's versioning,
  lifecycle, policy, encryption or public access. The role can be taken only by OpsX's own server role.
- **Encryption:** Restic encrypts everything on the server before it leaves; each repository's password and OpsX's master
  key are escrowed in the bucket for the recovery keys (age; OpsX holds only their public halves). S3 also encrypts at rest.
- **Sealed secrets:** sessions and passwords reach a server encrypted to that server's own key.
- **Agent limits:** it runs only plans signed by OpsX, writes only to the bucket its `recovery.conf` names, and runs
  Splunk's PostgreSQL tools only from inside that Splunk installation.
- **Customer isolation:** accounts limited to some customers can't open Recovery; every query is filtered too.
- Everything is audited.

## Without OpsX

Everything needed is outside OpsX: the bucket (your AWS access, read is enough), Restic (any recent version) and a
recovery key file (age). OpsX, its database and its servers can all be gone.

```bash
aws s3 ls s3://<bucket>/escrow/ --recursive                       # one .age file per repository: escrow/<customer>/<server>/<item>.age
aws s3 cp s3://<bucket>/escrow/<customer>/<server>/<item>.age .
age -d -i recovery.key <item>.age                                 # the repository's password
export AWS_PROFILE=<yours> RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<item> RESTIC_PASSWORD=<password>
restic snapshots                                                  # every backup; each part of one backup is one snapshot (tag opsx-job=<backup id>)
restic restore latest --target ./restore --verify                 # or a snapshot id; then pg_restore, mysql < dump.sql, …
```

The S3 folder names are ids: `ENVIRONMENT.md` in OpsX's own backup (*Rebuild OpsX*, above) lists every server and
customer with its folder. An object overwritten in the last 30 days still has its earlier version (`aws s3api
list-object-versions`).

## Repositories no longer used

When an item disappears from discovery (a folder now saved inside another one, an application removed), its repository
is listed under *Settings › Backup storage › Repositories no longer used*, with the item that holds its files now. Its
backups are kept. An admin may press *Check and remove*: OpsX compares, with Restic's own listings, every file of its
newest backup with a newer complete, checked backup of the holding item. Only if every file is there are its snapshots
forgotten and pruned (its backups leave History; the row stays as history). If any file is only in the old repository
(deleted from the server since), nothing is removed and the files are named.

## Export to S3 (removed)

Removed in amendment 3: Retrieve is the portability path. After the update the worker deletes, once, whatever an export
left under `exports/` in the bucket (with a session that reaches nothing else); the bucket's lifecycle rule removes
anything still there within a day. No backup, schedule or key is touched.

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
  schedules and new items, retention, leftovers of a cancelled run, removing a repository no longer used, the exports
  clean-up, retrieval and its continuation on another machine, OpsX itself, isolation).
- *Settings › Backup storage › Test again*: the same rules proven against the real bucket (tags required, other customer
  refused, one repository per session, no deletes by a backup job, upkeep narrowed to one repository, no permanent
  deletes, versioning on).
