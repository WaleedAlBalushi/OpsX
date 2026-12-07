# Environment recovery: export, restore, disaster recovery (ADR-0016)

Phase 6 makes a server's environment portable. OpsX exports it into an **encrypted package** and restores it on any
compatible Linux server: through OpsX, or with no OpsX at all. Home: Infrastructure › **Recovery** (`/recovery`).

A server counts as **recoverable** only when one of its packages passed a restore test with application checks (**L4**)
and its files still pass the integrity check (**L1**). A package that exists is a backup, not a proven recovery.

| Level | Proves | Produced by |
|---|---|---|
| L0 | The package is stored | the export |
| L1 | Every file still matches its SHA-256 (no key needed) | OpsX, hourly for packages in its store; *Check integrity now* |
| L2 | The package decrypts with a key you hold | a restore report |
| L3 | Files, users, databases restored | a restore report |
| L4 | The application checks passed too | a restore report, or a restore OpsX ran itself |

## 1. Once: keys, a store, the agent

1. **Recovery keys** (Recovery › Keys and stores). On a computer you trust: `age-keygen -o primary.key`. Keep the file
   **offline, in two places**. Register only the public key it prints (`age1…`). Add a **break-glass** key the same way.
   OpsX refuses a private key and never holds one, so a compromise of OpsX can't decrypt any package. Losing every key
   loses the packages.
2. **A store**: *OpsX's volume* (agents send parts to OpsX at an address they can reach, for example
   `http://10.0.1.5:15180`), or *a folder on the servers* (a mounted disk). OpsX's volume is **not off-site**: it lives
   with OpsX.
   - The OpsX address must be reachable from the servers. OpsX listens on `127.0.0.1` by default: allow it on the VPC
     only (a security-group rule for the servers' group), never publicly.
3. **The agent**: Add connection installs it on every server it connects. Run the connection command again after adding
   or changing a store: it gives the agent OpsX's signing key and the allowed stores. By hand: Recovery › *Install the
   recovery agent on a server* (the command now carries `--signing-key` and `--store`). The installer adds `age`, `zstd`
   and `openssl` from the system repositories (`--no-tools` skips that).
4. Keep with your keys, for a restore without OpsX: the **OpsX signing key** (*Copy the OpsX signing key*) and the
   **restore tool** (*Download opsx-restore*; also in the public `opsx-connect` repository).

## 2. Export a server

Recovery › the server › **Export this server**:

1. **Choose** the applications, *System settings and users*, extra folders, and for Splunk the method:
   - *Live, without hot buckets* (default): no downtime; events since the last bucket roll are missing (said in the
     package).
   - *Two passes with a short stop*: complete. After pass 1 the job **waits**; stop Splunk in Splunk › Control (its own
     approval), click **Continue**, then start Splunk the same way.
   - *Live, everything*: hot buckets crash-consistent at best.
2. **Secrets** found by discovery are left out. Approving one includes it and makes the request **high risk**; a restore
   without it asks for it instead.
3. **Preview** shows the size, the service impact, the risk and why, every part with its consistency, everything left
   out with the reason, and what the new server needs. Blockers say what to fix first.
4. **Request export** with a reason. A **SOC lead or admin other than you** approves (password again for high risk).
   An admin may approve their own low or medium export only in a permitted non-production environment (Admin Override,
   recorded as such).
5. **Progress** follows by itself: component, bytes read, parts, rate. **Cancel** stops it; a job interrupted by a
   reboot **Continues** where it was (finished streams are kept).

What the agent does: tar → zstd → cut into parts (1 GiB by default) → each part a separate `age` file for your keys →
sent to the store with a one-job token. Only ciphertext touches the disk and leaves the server. OpsX then signs the
package index (`PACKAGE.json.sig`) and adds the restore tool.

## 3. Packages

Recovery › Packages: evidence level, store, size, last test. *Check integrity now* re-hashes every file (L1).
**Download** (SOC lead or admin, with the password): a one-use link valid 10 minutes, a `.tar` of the package. **Hold**
keeps a package from retention and deletion. **Delete** (admin, password) removes it from OpsX's store; a folder
package stays where it is.

## 4. Restore through OpsX (normal recovery)

1. On the destination (connected to OpsX, agent installed), put the recovery key, once:
   `sudo install -d -m 700 /etc/opsx/recovery-keys && sudo install -m 600 /dev/stdin /etc/opsx/recovery-keys/primary.key`
   (paste the key, then Ctrl+D). OpsX never holds it; without it the restore stops before anything changes.
2. Package › **Restore to a connected server**: the destination, *move existing folders aside* (otherwise an existing,
   non-empty target stops that part), *start services after*, a reason. High risk: another SOC lead or admin approves
   with their password.
3. The destination's agent fetches the package, checks OpsX's signature and every file, and runs **the package's own
   restore tool** (its bytes are vouched for by the signed index). The report becomes evidence (L3 or L4) automatically.

## 5. Restore without OpsX (disaster recovery)

You need the package folder (download, `rsync`, the folder on a disk…), a recovery key, and a Linux server with
`python3`, `age`, `tar`, `zstd`:

```
python3 restore/opsx-restore verify  PKG --pubkey opsx-signing.pem     # no key needed
sudo python3 restore/opsx-restore plan  PKG -i primary.key             # dry run, changes nothing
sudo python3 restore/opsx-restore apply PKG -i primary.key [--move-aside] [--start]
python3 restore/opsx-restore report PKG --json                          # import it in OpsX as evidence
```

Every package carries `README-RESTORE.md` with the same steps and a by-hand path (`age -d … | zstd -d | tar -x`).

## 6. Scheduled backups

Recovery › Scheduled backups (admin): server, store, every N hours, keep the newest N. **Another SOC lead or admin
approves it once** (a standing approval); then each run goes ahead. Scheduled exports never stop a service. Older
packages of the schedule in OpsX's store are deleted (held ones never).

## 7. What is supported

| Application | Support | Captured | Restored and checked |
|---|---|---|---|
| Files and folders | Supported (files only for the application inside) | tar with owners, modes, ACLs, xattrs | into empty targets; entry counts |
| System settings, users | Supported | systemd units, cron, sysctl, limits, logrotate, users and groups | **merged**: only missing files written; differences listed |
| PostgreSQL | Supported | `pg_dumpall --globals-only` + `pg_dump -Fc` per database | new databases only; table counts match |
| PostgreSQL in Docker | Supported | `pg_dumpall` through `docker exec` | dump written for you to load |
| Docker | Supported | compose folders, named volumes, local images (`docker save`), registry images by digest | volumes into new volumes; images loaded; `--pull`; projects started only with `--start` |
| Splunk Enterprise | Supported (single instance) | SPLUNK_HOME and every index path; three methods above | same version and architecture; `btool check`, every index and its buckets, splunkd running |
| OpsX | Supported | deploy folder (`.env` only if approved) + database dump | files, dump, and the command to load it |
| Wazuh | **Partly** | manager configuration, rules, agent keys, alert logs, indexer/dashboard configuration | overlaid on the **same Wazuh version installed first**; replaced files kept as `.pre-restore`. The indexer's data needs its own snapshot |
| Anything else | Files only: restore not verified | as files | as files |

Never captured: `/proc /sys /dev /run`, caches, network configuration, `fstab`, machine-id, cloud agents, SSH host keys,
OpsX's own agents. Indexer clusters and Splunk clusters are out of scope. AWS images and snapshots are a separate,
AWS-only feature (AWS › Backup & DR); Phase 6 doesn't depend on them.

## 8. Troubleshooting

| Message | Do |
|---|---|
| Exports aren't enabled on this server yet | Run the connection command (or the install command) again: it adds OpsX's signing key |
| … isn't an allowed store in recovery.conf | Add the store in OpsX first, then run the install again on the server |
| Missing on the server: age, zstd | The installer adds them; on an offline server install them from your own repository |
| The server isn't ready: recovery key on this server | Put the key in /etc/opsx/recovery-keys (step 4.1) |
| The plan's signature doesn't match | The plan didn't come from this OpsX (or recovery.conf has another OpsX's key): nothing ran |
| Damaged: failed its integrity check | A stored file changed. Restore from another package; investigate the store |
| A job shows *Interrupted* | OpsX or the server restarted. **Continue** resumes; **Cancel** stops it |

After editing `deploy/recovery/*`: `deploy/splunk-control/bundle.sh`, then `deploy/recovery/test-export.sh` (agent and
standalone restore, containers) and `deploy/recovery/test-opsx-flow.sh` (through a throwaway OpsX).
