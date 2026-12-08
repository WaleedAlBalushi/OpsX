# Application backups to S3 (ADR-0016)

OpsX finds the applications on each connected server and backs each one up **straight from that server to one S3
bucket** with Restic. The backup is encrypted, compressed and deduplicated, so only new data is uploaded. OpsX
**verifies every backup by reading it back** from S3 and keeps retention and storage use. It makes downloads and
retrieval commands, so a backup can be used anywhere **without OpsX**. OpsX doesn't restore, import or install anything.

Home: Infrastructure › **Recovery** (`/recovery`), the one recovery page. The earlier AWS Backup & DR page was retired;
`/aws/recovery` leads here. AWS templates and migration stay under AWS Operations.

## Once

1. **Connect the account and the bucket.** Open *Add connection*, copy the command, and run it in AWS CloudShell. It
   connects the servers and installs the recovery agent. It also lists the account's buckets: choose the backup bucket.
   - **What it applies, after one yes:** stack `OpsX-Backup-Storage`. That is three roles (a server's backups; retrieval;
     OpsX's upkeep), OpsX's right to use them, a bucket policy (HTTPS only; only OpsX's upkeep role deletes backup data)
     and two lifecycle rules (`exports/` after 7 days, unfinished uploads after 1 day), added next to the bucket's own.
   - **It proves deletion protection** with your own sign-in, then reports the bucket.
   - **OpsX then registers it and tests it by itself:** roles, customer isolation, deletion protection and Restic.
   - **The command never replaces** a bucket policy it didn't make. Run it again any time: it changes only what differs.
2. **Recovery key.** An admin clicks **Generate primary recovery key**. It is offered in *Backup storage* when there is
   none yet, and in *Settings › Recovery keys*.
   - **How it's made:** the browser makes the key (age X25519, the same format as `age-keygen`). You download the
     private key file and tick that it is saved. Only the public half (`age1…`) is registered.
   - **What it protects:** each application's repository password is escrowed in the bucket for this key, so backups
     stay readable without OpsX.
   - **Keep two copies apart**, and generate a **break-glass** key the same way, held by someone else. To register a
     key you made yourself, use *Advanced: register a public key you made yourself*.
3. **Discover** each server (Servers list › the server › Discover). Each application it finds gets a card.

## Daily work: one card per application

| Action | What happens |
|---|---|
| **Back up now** | Choose *Complete application*, *Configuration only* or *Data only*. For Splunk, configuration is `$SPLUNK_HOME/etc` and data is `$SPLUNK_HOME/var` (indexes, KV Store files, logs). Other applications always get the complete backup, and the plan says so. Splunk keeps running; hot buckets are left out and listed. |
| **Schedule** | Type, every N hours, keep the last N. Older backups beyond that are forgotten in S3, and OpsX's upkeep frees the space. Scheduled backups never stop a service. |
| **Export** | The newest backup, opened. **Download** a file, streamed from S3 through OpsX (nothing is kept in OpsX). Or a **retrieval command** for Linux or Windows: it fetches straight from S3 to any machine with a one-hour read-only session for that application only, checks every SHA-256, and installs nothing. It needs `curl` and `python3` (or `bunzip2`) on Linux, PowerShell on Windows. |
| **History** | Every backup: type, size, new data, time taken, and whether it is verified. **Verify now** reads it back again. **Hold** keeps it from retention. **Delete** (admin, password) forgets its snapshots. |

**Approvals.**

- **Standing approval:** a backup policy is approved once by a SOC lead or admin other than its creator. It then
  covers its scheduled runs and *Back up now*.
- **Admin Override:** an admin's own backup or policy on a lab or test server starts at once, recorded in the audit log
  (password needed; ADR-0013).
- **Always approved each time:** secrets or downtime.

**Verified** means every completeness check passed on the server, and OpsX read every file back from S3 with a retrieval
session and its SHA-256 matched. OpsX does this after each backup.

**Interrupted or failed.**

- **Interrupted** (the server restarted, or the agent stopped): click **Continue**. OpsX gives a fresh session and
  parts already in S3 aren't sent again.
- **Failed:** the card says why; *Back up now* again. Restic stores nothing twice.
- **Long backups** get a new session from OpsX every 40 minutes while they run, so the one-hour session limit doesn't
  stop them.

**Storage and cost.** *Settings › Backup storage* shows what is stored (after compression and deduplication), the
backed-up data, and an estimate at S3 Standard $0.023/GB-month. Requests and downloads are not included. **Run upkeep
now** prunes what was forgotten, runs Restic's `check` and measures the size. The worker also does this itself: daily,
and after deletions. A failed check marks that application's backups *Damaged*.

## Security in short

- **No keys stored:** OpsX holds no permanent AWS keys. Each backup gets a one-hour writer session for that one
  application's folder (`repos/<customer>/<server>/<app>/`), tagged with the customer and server. Backup sessions can't
  delete backups.
- **Secrets stay encrypted:** the session and the repository password reach the server encrypted to that server's own
  key, which the agent made and keeps root-only. The command channel (SSM history) holds ciphertext only.
- **Locked down at both ends:** the agent runs only plans signed by OpsX, and sends only to the bucket its
  `recovery.conf` names.
- **Permissions:** downloads, retrieval commands and deletions need a SOC lead or admin, the server's download roles,
  and the password again. Everything is audited.

## Without OpsX

The bucket holds everything:

- **Each repository** is under `repos/…`.
- **Each repository's password** is in `escrow/<customer>/<server>/<app>.age`, encrypted to your recovery keys.

With your own AWS access and a recovery key:

```bash
age -d -i opsx-recovery-key-primary.key app.age          # the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<app> RESTIC_PASSWORD=<password>
restic snapshots                                          # each file of a backup is one snapshot, tagged opsx-job=<id>
restic restore <snapshot> --target .                      # then: tar -xf <file>.tar, pg_restore <file>.dump, …
```

Each backup's `APPLICATION.md` gives its contents, versions, file formats, completeness results and compatibility.

## Compatibility

| Application | Captured | Use elsewhere |
|---|---|---|
| Files and folders | tar | any OS as files; Linux owners, ACLs and links don't carry over to Windows |
| PostgreSQL | `pg_dumpall --globals-only` + `pg_dump -Fc` per database | any OS, PostgreSQL of the same or a newer major version |
| PostgreSQL in Docker | `pg_dumpall` through `docker exec` | as above (SQL) |
| Docker | compose folders, named volumes, local images | any host running Linux containers |
| Splunk Enterprise (single instance) | SPLUNK_HOME and every index path | Linux, same version and architecture. Windows: possible but not documented by Splunk (install the same version, copy `etc/` and the index folders, rewrite absolute paths) |
| OpsX | deploy folder (`.env` only if approved) + database dump | Linux with Docker |
| Wazuh (partly) | manager configuration, rules, agent keys, alert logs | Linux, the same Wazuh version installed first |

Never captured: `/proc /sys /dev /run`, caches, network configuration, `fstab`, machine-id, cloud agents, SSH host keys.
Clusters are out of scope.

## Older packages

Backups made before S3 (packages, format `opsx-recovery/1`) stay listed under History.

- **In OpsX's volume:** they can be downloaded (`.tar`) until they expire.
- **In a server's folder:** OpsX shows the path.
- **To open one:** use `opsx-restore` (the link in the package's row) with your recovery key, as its `README-RESTORE.md`
  says.

No new packages are made.

## Troubleshooting

| Message | Do |
|---|---|
| This server's agent is older; backups need 0.4.1 | Run the connection command once more (Add connection › CloudShell); it updates the agent |
| … the bucket isn't an allowed store in recovery.conf | The same: the connection command names the bucket on each server |
| No recovery key yet | Generate one (Backup storage, or Settings › Recovery keys) |
| couldn't download Restic from github.com | The server needs HTTPS to github.com once (the agent checks the pinned SHA-256) |
| Incomplete: a completeness check failed | History › the backup lists the failed check (a missing path, an unreadable dump, files missing) |
| Damaged | A read-back or Restic's check failed: use another backup; Run upkeep now shows the detail |
| A backup is already running on this server | One at a time; wait for it |

After editing `deploy/recovery/*`: run `deploy/splunk-control/bundle.sh`. Then run `deploy/recovery/test-s3.sh` (the
agent against an S3 gateway: sealed secrets, renewal, interruption) and `deploy/recovery/test-opsx-flow.sh` (everything
through a throwaway OpsX).
