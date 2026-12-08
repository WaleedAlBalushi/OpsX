# Application backups: complete, verified, portable (ADR-0016)

OpsX finds the applications on a server, backs each one up into an **encrypted, portable package**, keeps them on a
schedule with retention, and proves each backup is **complete and intact**. The package is the engineer's: it works
with **no OpsX at all**. OpsX does not restore, import or install anything. Home: Infrastructure › **Recovery**
(`/recovery`).

A backup is **verified** when both hold:

| Check | Where | What it proves |
|---|---|---|
| Completeness | on the server, while the backup runs, before encryption | every path present; every part reads back (tar listing, `pg_restore` reading the whole dump, `zstd -t`); ≥ 99 % of the files on disk are in the archive; every Splunk index folder included (warm/cold bucket count); every PostgreSQL database dumped; every Docker volume captured |
| Integrity (L1) | OpsX, after the upload and then hourly | every file still matches the SHA-256 in the signed index |

A package in a **folder on the server** can't be re-read by OpsX: it shows *Complete*, never *Verified*. A backup older
than two intervals of its policy (a week without one) shows **overdue**. Packages made by agent 0.2 have no
completeness record and show *completeness not recorded*.

## Backups in S3: the daily work (ADR-0016 amendment 4)

Once the backup storage passed its test, every application card works with S3. The old package flow only shows when
there is no tested bucket.

| Action | What happens |
|---|---|
| **Back up now** | Choose *Complete application*, *Configuration only* or *Data only*. The server sends straight to S3 with Restic (encrypted, compressed, only new data uploaded); OpsX never carries the data. For Splunk, configuration is `$SPLUNK_HOME/etc` and data is `$SPLUNK_HOME/var` (indexes, KV Store files, logs). Other applications always get the complete backup, and the plan says so. Hot buckets are left out (Splunk keeps running). Approval: an approved policy; or an admin's own backup on a lab or test server as a recorded Admin Override (password); otherwise a SOC lead or admin approves it. |
| **Schedule** | Type, every N hours, keep the last N. Saved with your password; on a lab or test server an admin's own policy is approved at once (Admin Override, recorded), otherwise another SOC lead or admin approves it under *Backup policies*. Older backups beyond "keep" are forgotten in S3; OpsX's upkeep frees the space. |
| **Export** | The newest backup, opened: download each file (streamed from S3 through OpsX, nothing kept in OpsX), or a **retrieval command** for Linux or Windows. The command fetches straight from S3 to any machine with a one-hour read-only session for that application only, checks every SHA-256, and installs nothing. Password needed; audited. |
| **History** | Every backup: type, size, new data, time taken, verified or not. *Verify now* reads every file back from S3 with a retrieval session and compares its SHA-256. *Delete* (admin, password) forgets its snapshots. *Hold* keeps a backup from retention. |

**Verified** for an S3 backup means two things. First, every completeness check passed on the server. Second, OpsX read
every file back from S3 and its SHA-256 matched. OpsX does this after each backup and when you click *Verify now*.

**Upkeep:** the worker handles one repository every 10 minutes at most. Daily it runs Restic's `check` and measures the
stored size; after a forget it runs `prune`. A failed check marks that application's backups *Damaged*.
*Recovery › Backup storage (S3) › Run upkeep now* runs it for every repository at once. The panel shows the stored size
(after compression and deduplication), the backed-up data, and an estimated monthly cost (S3 Standard $0.023/GB-month;
requests and downloads not included).

**Without OpsX:** the password of each application's repository is in the bucket under `escrow/<customer>/<server>/<app>.age`,
encrypted to your recovery keys. With your AWS access and a recovery key:

```bash
age -d -i primary.key escrow-file.age    # the repository password
```

Then run `restic` with that password (see the backup's APPLICATION.md).

**Once per server: agent 0.4.0.** Run OpsX's connection command once more (Add connection › CloudShell). It updates the
agent and allows the bucket on that server (`STORES … s3:<bucket>`). Then click Discover on the server. After that,
everything is done in OpsX.

## Backup storage on S3: set-up (ADR-0016 amendment 4)

Backups move to one S3 bucket with Restic: each server sends straight to S3, and OpsX holds no permanent keys.
The set-up is part of the connection command (ADR-0021), so there is no separate script.

1. **OpsX server**: `cd ~/OpsX; git pull; sg docker -c "cli/opsxctl start"` (adds Restic to the image, migration
   `202612251000`).
2. **OpsX › Add connection › copy the command › AWS CloudShell** (the account that runs OpsX and owns the bucket).
   - **Account connected before:** it changes nothing else and asks nothing answered before.
   - **Lists the buckets:** it lists the account's buckets with their Regions. Choose one by number; Enter = none for now.
   - **One plan, one yes:** next to any other changes, the plan shows
     - stack `OpsX-Backup-Storage`: three roles, OpsX's right to use them, and a bucket policy;
     - two lifecycle rules, added next to the bucket's own.
   - **After the yes:** it applies the plan and proves deletion protection with your own sign-in. AWS must refuse to
     delete `probe/connect-deletion-check.txt`. Then it reports the bucket to OpsX.
   - **Never touched:** a bucket policy OpsX didn't make. The command says so and skips the storage.
   - **Run again:** it doesn't ask for the bucket and changes nothing when it's current. Use `--change` to choose another
     bucket, and `--review` to read the template without changing anything.
3. **OpsX registers the bucket and tests it by itself.** It finds the account and region. The connection page says
   "Backup storage … registered", and **Recovery › Backup storage (S3)** shows each check. An admin can also enter a
   bucket there and click *Save and test*, or *Test again*. What OpsX tests against AWS:

   | Area | What is tested |
   |---|---|
   | Bucket | Region, Block Public Access, encryption, bucket policy, versioning |
   | Sessions | A session without customer and server tags is refused |
   | Restic | Init (OpsX), two backups (the second stores nothing new), restore (read-only session), integrity check, prune (OpsX) |
   | Refusals | Writing or listing another customer's folder, another application, deleting backups, forget or prune by a backup job, writing from a retrieval session, opening the repository from another customer's session |

   A refusal counts only when AWS answers *AccessDenied*.
4. **Check without OpsX:** copy the command OpsX shows under the results into CloudShell. With your own sign-in it
   downloads the pinned Restic, checks its SHA-256, and reads the test repository.
5. Click *Remove test data*. The test uses two fixed test ids
   (`00000000-0000-4000-8000-0000000000a1` / `…b1`), never a real customer.

Deleting backup data in this bucket is refused for everyone, you included, except `OpsXBackupMaintainer`. To remove
something by hand, edit the bucket policy first.

## Export: the simple way

Recovery › an application's card › **Export**:

1. **Where the package goes.** *Download it from OpsX*: the agent sends the parts to OpsX's upload-only port; when it's
   ready, *Download and history* › **Download** (password again) gives a `.tar`. The package stays in OpsX until **24
   hours after the download, 7 days at most**, then it is deleted by itself (a held one never). *Keep it on the server*:
   the package stays in `/var/lib/opsx-recover/exports/<package>` on that server (root only); the card shows the copy
   command. OpsX never deletes it there.
2. **Encryption.** *Encrypted for your recovery keys* (needs one key, Advanced › Keys). On a **lab** server an admin may
   choose *Not encrypted*: a red warning says anyone with the files can read everything, the admin ticks *I understand*
   and gives the password, and it is audited (`recovery.export.unencrypted_authorized`). Secrets are never in it.
   Production, staging and test servers always need encryption; so does every package with a secret and every
   scheduled backup.
3. **Export.** An admin's own export on a permitted non-production server (lab by default) starts at once, recorded as
   Admin Override. Under the application's approved backup policy it starts at once too. Otherwise a SOC lead or admin
   approves it under *Backup requests*. One backup per server at a time.

Nothing else to set up: OpsX makes both stores itself. *Download it from OpsX* needs the upload address:

- On AWS, `opsxctl start` sets it once in `deploy/.env`: `OPSX_AGENT_BIND` = the server's **private** address,
  `OPSX_AGENT_PORT=5181`, `OPSX_AGENT_URL=http://<private address>:5181`. Only package uploads with a one-job token answer
  there (no page, no sign-in, no other API); the web UI and the database stay on `127.0.0.1`.
- The servers must reach it: run the connection command in **CloudShell** again. It shows *may send backup packages to
  OpsX (TCP 5181 … from its security group only)* among the changes and adds that rule to the OpsX server's security
  group. Then run it once on each server too (or in CloudShell): the agent learns the new store.
- Elsewhere set the three values by hand (empty `OPSX_AGENT_URL`: only *Keep it on the server*).

An unencrypted package has `manifest.json`, `APPLICATION.md` and parts without `.age`: `cat "parts/<c>/<s>".[0-9]* | zstd -d |
tar -x -C /target` (a `pg_dump` stream: `cat … > db.dump`). `APPLICATION.md` gives every command.

## Advanced (Recovery › Advanced): keys, storage, backup policies

Recovery keys, extra stores (a mounted disk on the servers), and backup policies (schedules with retention) are kept apart
from the simple export, under *Advanced*.

## 1. Once: keys, a store, the agent

1. **Recovery keys** (Recovery › Keys and stores). On a computer you trust: `age-keygen -o primary.key`. Keep the file
   **offline, in two places**. Register only the public key it prints (`age1…`). Add a **break-glass** key the same way.
   OpsX refuses a private key and never holds one. Losing every key loses the packages.
2. **A store**: *OpsX's volume* (agents send parts to OpsX at an address they can reach, for example
   `http://10.0.1.5:15180`, allowed on the VPC only, never publicly), or *a folder on the servers*. OpsX's volume is
   **not off-site**.
3. **The agent** (0.3.0): Add connection installs it. Run the connection command again after adding or changing a store.
   The installer adds `age`, `zstd` and `openssl` from the system repositories.
4. Keep with your keys: the **OpsX signing key** (*Copy the OpsX signing key*): it proves a package came from your OpsX.

## 2. The dashboard: one card per application

Discover a server (Recovery › Servers › the server › *Discover*). Each application found gets a card: status, last
backup, storage, schedule, and a running backup's progress.

- **Back up now** (engineer and up). Without a backup policy it waits for a **SOC lead or admin other than you**. Under
  an approved policy it **starts at once** (standing approval, recorded on the job). Secrets or downtime still need an
  approval each time.
- **Schedule** (admin): store, every N hours, keep the newest N. **Another SOC lead or admin approves it once**; that
  approval covers the scheduled runs and Back up now for this application. One policy per application.
- **History and download**: each backup with its status and checks. **Download** (SOC lead or admin, password again): a
  one-use link valid 10 minutes, a `.tar` of the package. **Hold** keeps one from retention; **Delete** (admin, password).

Services aren't interrupted: scheduled backups never stop a service (a policy with downtime is refused), Splunk uses
*live, without hot buckets* (events since the last bucket roll are missing, and the package says so), databases are
dumped by their own tools, and **one backup per server at a time** (a scheduled run that finds another backup running is
skipped and audited). The agent is rate-limited (50 MiB/s by default).

A server's page still has **Custom backup** for several parts at once (applications, folders, system settings), with
the full preview; it goes through the same approval.

## 3. What a package holds

```
PACKAGE.json            plain index: files with SHA-256, components with their completeness counts, application
PACKAGE.json.sig        OpsX's Ed25519 signature of PACKAGE.json
APPLICATION.md.age      encrypted: what is inside, versions, formats, Linux and Windows commands, dependencies,
                        platform-specific files, compatibility, secrets left out, every completeness check
manifest.age            encrypted: the full machine-readable manifest
README-RESTORE.md       plain: how to check and unpack it
parts/<component>/<stream>.NNNN.age   the data, cut into parts (1 GiB by default), each its own age file
restore/                the signing key and the opsx-restore helper (packages in OpsX's store)
```

Formats are standard: `age` encryption, `zstd` compression, POSIX `tar` (owners, modes, ACLs, xattrs), PostgreSQL in
`pg_dump` **custom format** (D4: read it with `pg_restore` of the same or a newer major version on any OS), Docker
images as `docker save` archives.

## 4. Using a package without OpsX

```
sha256sum -c <(python3 -c 'import json;[print(f["sha256"]+"  "+f["name"]) for f in json.load(open("PACKAGE.json"))["files"]]')
age -d -i primary.key APPLICATION.md.age > APPLICATION.md          # read this first
for p in "parts/<component>/<stream>".*.age; do age -d -i primary.key "$p"; done | zstd -d | tar -x -C /target
for p in "parts/postgresql/db-<name>".*.age; do age -d -i primary.key "$p"; done > db.dump && pg_restore -d <name> db.dump
```

`APPLICATION.md` gives the exact command for every stream, and a PowerShell version for Windows. Optional checker:
`python3 restore/opsx-restore verify . --pubkey <OpsX signing key>` (signature and every file).

## 5. Compatibility

| Application | Captured | Use elsewhere |
|---|---|---|
| Files and folders | tar | any OS as files; Linux owners, ACLs and links don't carry over to Windows |
| PostgreSQL | `pg_dumpall --globals-only` + `pg_dump -Fc` per database | any OS, PostgreSQL of the same or a newer major version |
| PostgreSQL in Docker | `pg_dumpall` through `docker exec` | as above (SQL) |
| Docker | compose folders, named volumes, local images, registry images by digest | any host running Linux containers |
| Splunk Enterprise (single instance) | SPLUNK_HOME and every index path | Linux, same version, build and architecture. Windows: possible but not documented by Splunk (install the same version, copy `etc/` and the index folders, rewrite absolute paths); apps with Linux binaries or scripts won't run |
| OpsX | deploy folder (`.env` only if approved) + database dump | Linux with Docker |
| Wazuh (partly) | manager configuration, rules, agent keys, alert logs | Linux, the same Wazuh version installed first |

`APPLICATION.md` lists the platform-specific files it found (Linux and Windows programs, scripts, service units).
Never captured: `/proc /sys /dev /run`, caches, network configuration, `fstab`, machine-id, cloud agents, SSH host keys.
Clusters are out of scope.

## 6. Troubleshooting

| Message | Do |
|---|---|
| Backups not enabled on this server yet | Run the connection command (or the install command) again: it adds OpsX's signing key |
| … isn't an allowed store in recovery.conf | Add the store in OpsX first, then run the install again on the server |
| Incomplete: a completeness check failed | History › the backup lists the failed check (a missing path, an unreadable dump, files missing) |
| *not checked: this server's pg_restore is older…* | The dump can't be read back on this server; the check is skipped, not passed |
| Damaged: a file failed its integrity check | A stored file changed. Use another backup; investigate the store |
| A backup is already running on this server | One at a time; wait for it |
| A job shows *Interrupted* | OpsX or the server restarted. **Continue** resumes; **Cancel** stops it |

After editing `deploy/recovery/*`: `deploy/splunk-control/bundle.sh`, then `deploy/recovery/test-export.sh` (agent,
completeness, APPLICATION.md, unpacking by hand; containers) and `deploy/recovery/test-opsx-flow.sh` (through a
throwaway OpsX).
