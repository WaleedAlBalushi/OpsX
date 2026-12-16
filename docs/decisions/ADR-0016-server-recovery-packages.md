# ADR-0016: Server recovery packages (Phase 6: export, restore, disaster recovery)

Status: accepted (1 Dec 2026, the owner approved decisions A1–A12 of `docs/rebuild/PHASE6_RECOVERY_DESIGN.md` as
recommended). The design document holds the full reasoning, formats and tests; this record keeps the decisions.

## Context

The owner wants to export a server's environment (applications, configuration, data, logs, metadata) into a package
that can be restored on any compatible Linux server, on any provider or on-premises, without that server, its provider
or OpsX being connected or even running. The Server File Explorer (ADR-0015) is read-only, unprivileged and masks
secrets on purpose, so it can't be a backup engine. Today's control channels (SSM, SSH) carry kilobytes.

## Decision

1. **A separate export agent per server**: `/usr/local/bin/opsx-recover` with its helper, reached only through its own
   SSM document `OpsX-RecoveryExport`, or over SSH as `opsx-recover` with a sudoers rule for exactly that program.
   Fixed verbs: `info`, `discover`, `inventory`, then (from P6.3) `prepare`, `start`, `status`, `cancel` and `cleanup`,
   plus `uname -s`. **It runs as root (A2)** because an export must read what every application owns. To compensate:
   - **no verb returns file content to OpsX**, only metadata and status;
   - export plans must be signed by OpsX (Ed25519) after an approved `recovery.export` operation;
   - the server's own `/etc/opsx/recovery.conf` (`ROOTS`, `DENY`) wins over any plan;
   - data goes only to stores allowed by that file.

   The file reader (ADR-0015) is unchanged and gains no verb.
2. **Package format `opsx-recovery/1`**:
   - a signed plaintext index (`PACKAGE.json` plus its signature, using OpsX's existing proof key);
   - an encrypted manifest;
   - encrypted, independently checksummed parts of about 1 GiB each;
   - a plaintext README and the restore utility.
3. **Encryption with `age` (A1)**: X25519 recipients, so packages decrypt with the standard tool without OpsX.
   - **OpsX holds only public recovery keys.** Each package goes to at least two recipients (primary and break-glass).
   - Secret classes (application secrets such as `splunk.secret` and `OPSX_MASTER_KEY`, credentials, private keys)
     are excluded by default (A5). They are included only by explicit choice, at high risk, into separate files that
     may have their own recipients.
   - The agent needs `age` and `zstd` from the distribution's repositories.
4. **Stores (A3, A4)**:
   - OpsX-local first, labelled "not off-site";
   - then S3-compatible buckets at any provider, through presigned URLs, so the agent never holds storage
     credentials;
   - or a folder on the source.

   Package data never travels through SSM or SSH output. For the lab, the S3 route or a VPC-only bind of OpsX is
   chosen at P6.3.
5. **Adapters**: `linux`, generic `files`, `splunk`, `postgresql`, `docker` and `opsx`, sharing one Python contract
   between agent and restore utility. Unknown applications are "files only — restore not verified".
   - **Splunk (A6):** a two-pass copy. First live warm and cold buckets, then a short stop through the existing
     approved `splunk.stop` / `splunk.start` for the hot buckets and the delta. No forced bucket rolls.
6. **Standalone restore utility `opsx-restore` (A12)**:
   - Python ≥ 3.8, standard library only, calling `age`, `tar` and `zstd`;
   - a manual `age` + `tar` path is documented too;
   - verify, unlock, inspect, dry-run plan, apply with a journal, check, report;
   - it never overwrites (`--move-aside` only on explicit choice).
7. **Evidence levels L0–L4.** "Recoverable" needs an application-level restore test (L4) on a package that still
   passes its integrity check (L1).
8. **Access (A10)**:
   - export: engineer requests, SOC lead approves (not the requester); risk rises with secrets or downtime;
     production needs a change request;
   - download: SOC lead or admin, with MFA step-up within 10 minutes and expiring links;
   - scheduled backups run under one approved standing change per schedule (A7).
9. **Full server images are advice only in Phase 6 (A8).** AWS image export needs a separate IAM and cost approval.
10. **UI (A11):** Infrastructure › Recovery (`/recovery`), one page with Readiness · Packages · Protection · Tests, plus
    a Recovery section on each server page. AWS Backup & DR stays and is linked.
11. **Lab resources (A9)** are approved per test, with the cost shown before each one.

## Consequences

- **One more paste per server and one more SSM document.** The owner creates the SSM document and gives OpsX's SSM
  role `ssm:SendCommand`, `ssm:GetCommandInvocation` and `ssm:GetDocument` on it — an IAM change the owner makes, as
  for the file reader.
- **A privileged agent is the largest new trust in OpsX**; it is limited as in rule 1, not removed.
- **Losing every recovery key loses the packages.** That is the price of OpsX never holding them.

## Amendment (7 Dec 2026, P6.3–P6.7 built)

The owner asked for the rest of Phase 6 on 7 Dec 2026 and approved these changes to the decisions above:

1. **Downloads need the password again**, not an MFA step-up: MFA was removed (ADR-0017). SOC lead or admin, the
   server's download roles, a one-use link valid 10 minutes, audited.
2. **Restore through OpsX** to a connected server (new): the destination's agent gets `restore_prepare` and
   `restore_start`, accepts only a plan signed by OpsX after an approval (high risk, another SOC lead or admin, password),
   fetches the package with a one-job token, checks OpsX's signature and every file, and runs the package's own restore
   tool. **The recovery key is placed on the destination by an engineer** (`/etc/opsx/recovery-keys`): OpsX still never
   holds a private key.
3. **The restore tool is not installed on servers.** OpsX adds it to every package in its store, covered by the signed
   index; folder packages get it from OpsX or the public `opsx-connect` repository. This keeps the agent's SSM installer
   document under AWS's 64 KB limit.
4. **Wazuh** is a new adapter, **partly supported**: configuration, rules, agent keys and alert logs, overlaid on the
   same Wazuh version installed first; the indexer's data needs its own snapshot.
5. **Stores in this phase**: OpsX's volume (agents send to an address the owner makes reachable inside the VPC) and a
   folder on the servers. An S3-compatible off-site store is not built yet (it costs money; the owner chooses it).
6. **Plans arrive in chunks** (the channel carries 6,000 characters per call); the agent assembles them and checks the
   signature over the whole plan before anything runs.

Resolved: the offline connection command is two pastes.

## Amendment 2 (8 Dec 2026, application backups; owner approved D1–D4)

The owner narrowed Phase 6: OpsX's responsibility ends at a complete, verified, portable backup that an engineer can use
independently.

1. **D1: OpsX restores nothing.** `POST /recovery/restores` and the agent's fetch route are removed, and so is the
   restore UI. The agent's `restore_prepare` and `restore_start` verbs stay in place but OpsX no longer sends them;
   `opsx-restore` stays as an optional helper and isn't extended. No import, installation or destination management.
2. **D2: one backup per application, a policy approved once.** A backup policy (schedule + retention) per application is
   approved by a SOC lead or admin other than its creator. That standing approval covers its scheduled runs and
   *Back up now*. Secrets or downtime still need an approval each time (a scheduled run with secrets waits for one).
   A run without a policy waits for an approval as before. *Superseded by ADR-0026 amendment 1, decision 3: routine
   backups and schedules by an engineer start at once; secrets need a SOC lead or admin once.*
3. **D3: `APPLICATION.md` is encrypted in the package** (`APPLICATION.md.age`): contents, versions, formats, Linux and
   Windows commands, dependencies, platform-specific files, compatibility, secrets left out, completeness results.
4. **D4: PostgreSQL stays in `pg_dump` custom format**, documented (any OS, same or newer `pg_restore`).
5. **Verified = complete + intact.** The agent (0.3.0) checks completeness on the server before encryption (paths,
   each part read back, files on disk vs archive, Splunk indexes, databases, volumes); OpsX re-hashes every file (L1).
   Restore-test levels L2–L4 are no longer the headline; imported restore reports are still kept.
6. **No unneeded interruption:** scheduled backups never stop a service, one backup per server at a time, Splunk
   live without hot buckets by default, the agent rate-limited.

## Amendment 3 (8 Dec 2026, the simple export; owner's choices)

1. **Select, Export, download.** Each application card has Export: the package goes to OpsX (downloaded from there) or
   stays on the server's own disk, chosen per export. OpsX makes both stores itself (`recovery_stores.builtin`).
2. **Temporary storage.** A simple export in OpsX's volume is deleted 24 hours after its first download, or after 7 days
   (`expires_at`); held packages never. Scheduled backups keep their own retention. A package kept on a server is never
   deleted by OpsX.
3. **Lab packages without encryption**, explicitly authorized: an admin, a lab server, the warning acknowledged, the
   password, audited; no secret in it. The signed plan says `encryption: none`; the agent refuses such a plan with
   recipients or a secret. Encryption stays mandatory for production, staging, test, secrets and schedules.
4. **Upload-only port.** OpsX listens for package uploads on a second port (5181) that serves nothing else; `opsxctl`
   binds it to the private address on AWS, never a public one. The connection command (CloudShell) allows only connected
   servers' security groups to reach it, shown before the yes. No AWS cost.
5. An admin's own export in a permitted non-production environment starts at once as Admin Override (the existing rule).

## Amendment 4 (8 Dec 2026, backups to S3 with Restic; owner's choices)

Assessment: `docs/rebuild/PHASE6_S3_RESTIC_ASSESSMENT.md` (in the archive tag).

1. **One engine: Restic** (pinned version, SHA-256 checked) does chunking, deduplication, compression, encryption,
   retention and integrity checks. OpsX's adapters still decide what to back up and how to make it consistent; the
   completeness rules stay in the agent. Our own part writer (zstd + split + age) is replaced.
2. **One storage: an S3 bucket** in the owner's account (lab: `opsx-backups-lab-2026`, eu-north-1, in the same account as
   the OpsX server). Data goes from the source server straight to S3, never through OpsX. One Restic repository per
   application: `repos/<customerId>/<serverId>/<appKey>/`. Temporary exports: `exports/<customerId>/<serverId>/…`
   (deleted by a lifecycle rule after 7 days). Each repository password is escrowed to the owner's age recovery keys
   under `escrow/`, so backups stay readable without OpsX.
3. **No permanent keys.** OpsX's instance role assumes three roles, made by the connection command (ADR-0021)
   after its one yes: it lists the account's buckets, the owner chooses one, and stack `OpsX-Backup-Storage`
   (`deploy/aws/backup-storage.yaml`) is applied. The command proves deletion protection with the owner's own sign-in and
   reports the bucket. OpsX then registers it and tests it by itself:
   - `OpsXBackupWriter`: for a source server's job;
   - `OpsXBackupReader`: for a retrieval command or download link;
   - `OpsXBackupMaintainer`: for OpsX's own init, prune, check, usage and escrow.
   Writer and reader sessions must carry `customer` and `server` session tags, and their role policies allow only that
   customer's and server's folder. OpsX's session policy narrows it further, to one application. Sessions last at most
   1 hour (role chaining); a backup cut off by expiry resumes with a new session.
4. **Deletion:** only the maintainer deletes backup data (bucket policy); writers delete only their Restic lock files.
   Prune and checks run on the OpsX server. In the lab, versioning stays off: an overwrite would be found by `check`,
   but not undone. Production: a separate backup account with versioning.
5. **How an S3 backup is made (stages 6.3–6.8, 8 Dec 2026).**
   - **Restic snapshots:** each stream (a folder's tar, a database dump) goes uncompressed into one Restic snapshot from
     stdin, tagged with the job, the application and the backup type. The completeness checks read the same bytes;
     `manifest.json`, `APPLICATION.md` and `PACKAGE.json` are snapshots too.
   - **What OpsX keeps:** the package row lists the snapshots with sizes and SHA-256.
   - **Verified:** complete on the server, and every file read back from S3 with a retrieval session, its SHA-256
     matching.
   - **Backup types:** configuration, data or complete. For Splunk these are `$SPLUNK_HOME/etc`, `$SPLUNK_HOME/var` and
     everything; other applications get the complete backup.
   - **Retention:** `forget` of whole backups, then `prune` by OpsX's upkeep.
   - **Downloads:** streamed from S3 per file. Nothing is kept in OpsX.
   - **Retrieval commands:** Linux or Windows, with a one-hour read-only session per application.
   - **Agent:** 0.4.0 fetches the pinned Restic itself (SHA-256 in the signed plan) and allows only `s3:<bucket>` from
     `recovery.conf` STORES.
   - **Admin Override (ADR-0013):** an admin's own backup or policy on a permitted non-production server is approved as a
     recorded Admin Override, never for high risk.
   - The plain-text secrets in the command channel that this point first recorded as a known limit are gone:
     amendment 5.
6. **Retired** (amendment 5): the OpsX temporary store, upload port 5181, "keep on the server", the unencrypted lab
   export, whole-server exports and package restores. Old `opsx-recovery/1` packages stay readable with `opsx-restore`.

## Amendment 5 (8 Dec 2026, Phase 6 finished: one backup system)

1. **One path.** Every backup goes from the server straight to S3 with Restic.
   - **Retired:** the package writer (age parts) in the agent, the stores OpsX's volume and the server's folder, upload
     port 5181 (nginx listener, compose port, `opsxctl`, the connection command's security-group rule), the simple and
     whole-server exports, the unencrypted lab export, store management, and the agent's `seal`, `restore_prepare` and
     `restore_start` verbs.
   - **Agent 0.4.1** is S3-only.
   - **Older packages** stay listed, downloadable from OpsX's volume until they expire, and deletable.
2. **Secrets sealed per server.** The agent makes its own RSA-3072 key (`/var/lib/opsx-recover/agent-key.pem`,
   root-only) and reports the public half in `info`. OpsX encrypts the plan's secrets to it (RSA-OAEP, SHA-256), so the
   SSM history and the agent's job folder hold ciphertext only. The decrypted copy is root-only, for that job, and
   removed when the job ends.
3. **Long backups.** Restic takes its S3 session from a token-protected endpoint on 127.0.0.1 that the agent serves for
   the running job. It fetches the session again when it expires. While a backup runs, OpsX sends a new one (`renew`,
   signed by OpsX, sealed to the server) every 40 minutes, so the one-hour limit of role chaining no longer ends a
   backup. Verified with Restic 0.19.1.
4. **Retry.** An interrupted backup continues with a fresh session; parts already in S3 are not sent again. A failed or
   cancelled one is cleaned up on the server, and backing up again stores nothing twice. Upkeep runs `restic unlock`
   (stale locks only) before prune and check.
5. **Retrieval command** needs no `bunzip2`: Python's bz2 is used where it's missing.
6. **Recovery keys from the browser** (age X25519, the private key only downloaded, confirmed, never sent).
7. **One recovery page** (owner, 8 Dec). Recovery is the only recovery page. The AWS Backup & DR page (AWS snapshot
   inventory, DR plans, drills) and its API `/api/aws/recovery` were retired; `/aws/recovery` redirects to `/recovery`,
   and the AWS Command Center links to the volumes and snapshots view instead. Data already recorded (DR plans,
   drills, restore tests) stays in the database. AWS templates and migration stay under AWS Operations.

