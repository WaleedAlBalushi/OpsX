# Phase 6 — Server Environment Export, Import and Disaster Recovery: Technical Design

Status: **approved (1 Dec 2026): decisions A1–A12 as recommended; recorded in ADR-0016.** Still open: the lab network
route for A4 (chosen at P6.3); each lab resource in A9 is approved per test, with its cost shown first. Written 1 Dec
2026 from the repository at branch `rebuild/opsx-v3`.

**Goal in one line:** an engineer selects a server, OpsX exports its environment into an encrypted, self-describing
recovery package, and the engineer restores the supported parts on any compatible Linux server — on any provider or
on-premises — without that server, its provider or OpsX itself being connected or even running.

**What success means:** an environment is called *recoverable* only after a restore test of a package proves it
(§10). A package that was created, or that passes its checksums, is a backup, not a verified recovery.

---

## 1. What already exists and what we reuse

| Area | What is there (file) | Reuse in Phase 6 | Not reused, and why |
|---|---|---|---|
| Servers and connections | `servers`, `connections` tables; `server/src/execution/{servers.controller,run,adapters,access,inventory}.ts`. SSH (host-key pinning) and AWS SSM (`ssmExec`, `sshExec`, `withSlot` concurrency) | The control channel to the source server: start, poll and cancel export jobs. One connection per channel, as for the file reader | SSM output is capped at ~24,000 characters, and SSH output at `maxBytes: 64_000`. **No package data goes through these channels**, only small JSON status |
| Server File Explorer (ADR-0015) | `deploy/server-files/{fsread.py,opsx-fsread,install.sh,OpsX-FileRead.ssm.json}`, `server/src/server-files/*` | The installer pattern (one paste per server, root-owned `/etc/opsx/*.conf`, a fixed-verb program behind its own SSM document or SSH user). Its listing and stat code, as reference for sizes, owners and modes during discovery | **The reader itself is not touched and gains no verb.** It runs as the unprivileged `opsx-fsread`, masks secrets and returns bounded windows: right for reading, useless as a backup (a masked file is not the file) |
| Splunk Configuration Explorer (ADR-0014) | `deploy/splunk-config/splunkconf.py`, `server/src/splunk-config/*` | `SPLUNK_HOME` detection, the Splunk-user model and the btool knowledge, for the Splunk adapter's discovery and post-restore checks | Its read and apply channels stay as they are |
| Splunk service control (ADR-0011) | `deploy/splunk-control/*`, `server/src/operations/splunk-control.ts` (`splunk.stop` / `splunk.start`, with approval) | **The only way an export stops or starts Splunk** (§6, Splunk), as sub-steps of an approved export operation. The export agent has no stop verb | — |
| Operations engine (ADR-0010, ADR-0013) | `server/src/operations/{catalog,policy,store,run,planning,override}.ts`, the `operator` container (`server/src/operator.ts`) | The request → policy → approval → run → verify → evidence flow, risk levels, "nobody approves their own request", Admin Override in permitted non-production environments, and change requests for production. A new target kind `server` with actions `recovery.export` and `recovery.cleanup` | No second engine and no "run a command" action |
| AWS recovery actions | `server/src/operations/actions-recovery.ts` (AMI creation, snapshot restore test, copy and share), `web/src/pages/AwsRecovery.tsx` (Backup & DR at `/aws/recovery`) | The principle already in the code: "Backup completed is not the same as recovery verified". The AMI action is the AWS route for the secondary *full image* method (§7) | AWS-only by nature; Phase 6's main path must not depend on it |
| Secrets and signing | `server/src/security/secretbox.ts` (AES-256-GCM under `OPSX_MASTER_KEY`), `security/proof-signing.ts` (Ed25519 key derived from the master key with HKDF; verifiable with OpenSSL) | `secretbox` encrypts the storage credentials OpsX keeps. `proof-signing` signs each package's outer index, so a forged or altered package is detected even though anyone holding the public recovery key could create an encrypted file | Not used to encrypt package data: the package must be decryptable without OpsX's master key (§8) |
| Audit and Activity | `audit()` in `server/src/audit.ts`, the hash-chained Activity Log (`opsxctl activity-verify`) | Every plan, approval, export, download, key change, test result and deletion is audited | — |
| `opsxctl backup` | `cli/opsxctl` `cmd_backup` (`pg_dump -Fc` into `deploy/backups/`) | The core of the OpsX adapter (§6) | Today it writes an unencrypted dump beside the install; Phase 6 packages it, encrypts it and stores it off the host |
| UI kit | `web/src/app/aws/kit.tsx` (Tile, Panel, Gauge, Stack, Switch, Disclose), the V3 page frame and states | The Recovery workspace (§11) uses the same kit and the same empty, loading, error, stale and not-connected states | — |

## 2. What is missing

1. **An agent that may read a whole application environment** (Splunk buckets owned by `splunk`, PostgreSQL data,
   Docker volumes owned by root) and that **never returns content to OpsX**: only encrypted data to a store, and only
   metadata to OpsX.
2. **Discovery** beyond a file listing: OS, packages, services, Docker, databases, Splunk, scheduled tasks, users,
   mounts, firewall, sizes, and honest "couldn't read" flags.
3. **A deterministic planner** that turns an inventory into a reviewable plan: what is included, the method per part,
   size, downtime, consistency, exclusions with reasons, and secrets that need a decision.
4. **A package format** that is versioned, encrypted, chunked, checksummed, signed, self-describing and usable without OpsX.
5. **Large-data transfer**: streaming, chunked, resumable, rate-limited, with staging space checks. Today's channels
   carry kilobytes.
6. **Storage for packages** off the source server, with quotas, retention and download.
7. **A standalone restore utility** with dry run, conflict protection, a resumable journal, secret prompts,
   post-restore checks and a report.
8. **Application adapters** (generic files, Linux system, Splunk, PostgreSQL, Docker, OpsX) with a plug-in contract.
9. **Recovery evidence levels and readiness**, so "has a backup" and "proven recoverable" are never the same word.
10. **Scheduling, retention and integrity checks** for recovery points.
11. **The Recovery workspace** in the web UI and `opsxctl recovery …` in the CLI, both on the same API.

## 3. Architecture

```
                 OpsX (API, worker, operator)                         Recovery store (off the source server)
  ┌──────────────────────────────────────────────────────┐          ┌───────────────────────────────────────┐
  │ Discovery ─► Planner ─► Operation (policy, approval) │          │ OpsX-local volume   or   S3-compatible│
  │                               │                      │          │ bucket (any provider, any S3 API)     │
  │ Recovery history, readiness,  │ control: start/poll  │ presigned│  PACKAGE.json  PACKAGE.sig            │
  │ downloads, tests, schedules   ▼ (SSM or SSH, small)  │  URLs    │  manifest.age  parts/*.age            │
  └───────────────────────────────┬──────────────────────┘ ───────► │  restore/opsx-restore  README         │
                                  │                                 └───────────────▲───────────────────────┘
                   Source server  ▼                                                 │ encrypted parts only
  ┌──────────────────────────────────────────────────────────────────────────────────┴───┐
  │ /usr/local/bin/opsx-recover  (fixed verbs; own SSM document / SSH forced command)      │
  │   adapters: linux · files · splunk · postgresql · docker · opsx                         │
  │   capture ─► tar (owners, modes, ACLs, xattrs) ─► zstd/none ─► age ─► 1 GiB parts ─► PUT│
  └──────────────────────────────────────────────────────────────────────────────────────────┘

  Destination server (anywhere, never connected to OpsX):
    opsx-restore verify ─► unlock (recovery key) ─► inspect ─► plan (dry run) ─► restore ─► check ─► report
```

Components and where they live:

| Component | Where | Role |
|---|---|---|
| Environment discovery | Agent verb `discover` + `server/src/recovery/inventory.ts` | Builds the inventory on the server, stores the full JSON on the server and a summary in OpsX |
| Backup planner | `server/src/recovery/planner.ts` (pure functions, unit-tested) | Inventory + options → plan. Deterministic. No AI anywhere in the decision |
| Export agent | `deploy/recovery/` → `/usr/local/bin/opsx-recover` + `/usr/local/lib/opsx/recovery/` | Runs approved plans only. Streams encrypted parts to the store |
| Application adapters | `deploy/recovery/opsx_recovery/adapters/*.py` | One module per application; the same code is used by the agent (capture) and the restore utility (restore, verify) |
| Package builder | Inside the agent (data parts) + `server/src/recovery/package.ts` (index, signature) | The agent produces parts and the encrypted manifest; OpsX checks the stored parts, writes and signs `PACKAGE.json` |
| Transfer and storage manager | `server/src/recovery/store.ts`, `upload.controller.ts` | Store back-ends, presigned URLs, upload tokens, quotas, retention, resumable uploads and downloads |
| Restore utility | `deploy/recovery/opsx-restore` (one Python zipapp, stdlib only) | Standalone. Copied into every package and kept in the repo |
| Verification engine | Restore utility `check` + `server/src/recovery/verify.ts` | Integrity checks without a key (OpsX side); application checks after a restore (utility side) |
| Recovery history | Tables in §12, Activity Log | Exports, recovery points, approvals, downloads, tests, failures |

Principles kept from the repository: one API for web and `opsxctl`; every route needs a role; writes carry
`X-OpsX-Request: 1`; every user action is audited; anything that changes a server is an approved operation; no fake
data (a fresh install shows "no recovery agent installed", not demo packages).

## 4. The export agent

**One more paste per server**, like the file reader: `deploy/recovery/install.sh` installs:

- `/usr/local/bin/opsx-recover` (the fixed entry point) and `/usr/local/lib/opsx/recovery/` (the Python package);
- `/etc/opsx/recovery.conf`, root-owned: `ROOTS` that may be exported (default `/`), `DENY` trees, the maximum
  staging size, the bandwidth limit, the store endpoints it may upload to, and the OpsX signing public key;
- `/var/lib/opsx-recover/` (mode 700), for job state, checkpoints and at most two staging parts;
- the dependencies `age` and `zstd` from the distribution's own repositories (decision A1);
- the SSM document `OpsX-RecoveryExport`, or the SSH route (decision A2).

**Verbs** (the SSM document's `allowedPattern`, like the existing documents):
`info`, `discover`, `inventory <page>`, `prepare <b64-plan>`, `start <job>`, `status <job>`, `cancel <job>`,
`cleanup <job>`, `uname -s`. Nothing else, and no verb returns file content.

**Why it runs as root, and what limits it.** An environment export must read what every application owns
(`/opt/splunk` as `splunk`, `/var/lib/postgresql`, `/var/lib/docker/volumes` as root). The file reader's model —
an unprivileged user that sees only what it may — would silently miss data, which Phase 6 must never do.
To compensate:

1. **No content returns to OpsX.** The control channel carries only metadata and status, never file bytes, so the
   agent can't be used as a reader that bypasses the file reader's masking.
2. **Signed plans only.** `prepare` accepts only a plan signed with OpsX's Ed25519 key (public key in
   `recovery.conf`), and only an approved `recovery.export` operation produces one. A caller who can reach the SSM
   document but not OpsX's key can't ask it for anything.
3. **Local limits win.** The server owner's `ROOTS` and `DENY` in `recovery.conf` override any plan. `/proc`, `/sys`,
   `/dev`, `/run` and the agent's own state are never exported.
4. **Data goes only to an allowed store.** Uploads go only to endpoints named in `recovery.conf`, using presigned
   URLs or a one-job upload token. The agent stores no long-lived storage credentials.
5. **Separate channel.** It has its own SSM document and SSH user, and shares nothing with diagnostics, the file
   reader or the Splunk channels.
6. **Bounded by default.** One export per server at a time, `nice`/`ionice` by default, and a bandwidth limit.

Honest limit: anyone who already has root, or `ssm:SendCommand` with `AWS-RunShellScript` on that server, can read
the data anyway. The agent adds no new path for them; it only must not create one for OpsX users.

## 5. Recovery-package format (`opsx-recovery/1`)

The package is a folder (or an object prefix in a bucket). The outer index tells a person or tool what the package is
without decrypting it, but reveals only what's needed to verify and store it. Everything else is inside `age` files.

```
opsx-recovery-<server>-<YYYYMMDDTHHMMSSZ>-<shortid>/
  PACKAGE.json          plaintext index (below)
  PACKAGE.json.sig      Ed25519 signature by OpsX over PACKAGE.json (verifiable with OpenSSL 3)
  README-RESTORE.md     plaintext, generic: how to verify, unlock and restore; no secrets, no inventory
  restore/opsx-restore  the restore utility (plaintext zipapp) + its SHA-256
  manifest.age          encrypted full manifest (below)
  parts/<component>/<0001>.tar.zst.age   (or .tar.age for data that is already compressed)
  parts/<component>/<0002>.tar.zst.age   …
  secrets/<class>.age   optional; only for approved secret classes; may use separate recipients (§8)
```

**`PACKAGE.json`** (plaintext): `format: "opsx-recovery/1"`, package id, created time (UTC), the OpsX instance id, the
source server's short name (decision A5b: this may also be a pseudonym), the agent version, the restore utility's
minimum version, the recipients' key fingerprints (not keys), the encryption (`age-encryption.org/v1`), compression,
part size, and the list of every file with its byte size and SHA-256. It also holds the package state (`complete` or
`incomplete`, with the failed components) and the signing key's id.

**`manifest.age`** (encrypted, JSON):
- **source:** OS, distribution, version, kernel, architecture, CPU, memory, mounts and filesystems, free space,
  time zone and locale; the cloud provider if detected, marked "not restored";
- **inventory:** packages (name, version, origin repository), services (systemd units, enabled or running), timers and
  crontabs, non-system users and groups (names, uids, gids, shells, homes; no password hashes unless approved),
  firewall rules (ufw / nftables / iptables-save, as reference), listening ports, Docker (engine version, compose
  projects, containers, images with digests, volumes), detected databases and applications;
- **components:** for each component, its adapter, method, paths, consistency level, part list, sizes, file count,
  checksum of the uncompressed tar stream, warnings, and the restore steps it supports;
- **exclusions:** every excluded path with its size and reason (pseudo-filesystem, cache, temp, provider-specific,
  denied by `recovery.conf`, secret not approved, …). Nothing is excluded without being listed;
- **secrets:** for each secret class, whether it is in the package and, if not, what the restore must ask for
  (e.g. "Splunk `splunk.secret`: not included; stored passwords in Splunk configuration can't be decrypted without it");
- **consistency:** per component — `stopped` (service stopped during capture), `snapshot` (filesystem snapshot),
  `application` (the database's own dump tool), `immutable` (e.g. Splunk warm/cold buckets) or `live` (files copied
  while they could change, marked crash-consistent at best);
- **restore guidance** and the expected post-restore checks per component (e.g. index names and event counts per index).

Format rules: tar in POSIX/PAX format with numeric owners plus names, modes, ACLs and xattrs (`--xattrs --acls`), so
ownership can be mapped on a destination where uids differ. Sparse files are kept sparse. One part is at most 1 GiB of
ciphertext by default (256 MiB–4 GiB configurable). Parts are independent `age` files, so one damaged part loses only
that part. The format version is checked by the restore utility, which refuses a newer major version with a clear
message.

## 6. Application adapters

Contract (Python, shared by agent and restore utility):

```python
class Adapter(Protocol):
    name: str                      # "splunk"
    support: Literal["verified", "supported", "generic"]   # verified = passed a lab restore test
    def detect(self, host: HostFacts) -> list[Finding]: ...          # discover: is it here, version, paths, sizes
    def plan(self, f: Finding, opts: Options) -> ComponentPlan: ...  # method, paths, downtime, consistency, secrets
    def capture(self, plan: ComponentPlan, out: PartWriter) -> CaptureResult: ...
    def restore_plan(self, comp: Component, dest: HostFacts) -> RestorePlan: ...  # dry run: conflicts, needs
    def restore(self, step: RestoreStep, journal: Journal) -> StepResult: ...
    def checks(self, comp: Component) -> list[Check]: ...            # post-restore verification
```

The planner in OpsX consumes the same `ComponentPlan` JSON, so the server and the UI show exactly what the agent will do.
New applications are new modules plus tests; nothing else changes. Unknown applications get the generic adapter and
are labelled **"files only — restore not verified"**.

| Adapter | Captures | Consistency | Restores | Checks after restore |
|---|---|---|---|---|
| `linux` (always) | System inventory; `/etc` selected config (systemd units in `/etc/systemd/system`, crontabs, timers, sysctl, limits, logrotate, users and groups); package list | Live (small, rarely written) | **Merges, never overwrites** `/etc`: new units, cron and config files are written where absent; differences go into the report for a person to apply. Users and groups are created with the same names, keeping uids/gids when free. Packages are installed only with `--install-packages`, after confirmation | Units load (`systemd-analyze verify`), users exist, packages present |
| `files` (generic) | Application folders the engineer selects or that discovery suggests (e.g. `/opt/<app>`, `/srv`, `/var/www`, `/home/*`) | Live, marked crash-consistent | Into empty or absent target folders only | File counts, sizes, ownership sample |
| `splunk` | `SPLUNK_HOME` (binaries, `etc/`: apps, users, system/local, indexes, saved searches, dashboards, deployment apps, licenses) and every index path read from `btool indexes list` (home, cold, thawed; volumes; paths outside `SPLUNK_HOME`) | Two passes (decision A6): **pass 1 live** — warm and cold buckets, which Splunk doesn't change once rolled; **pass 2 short stop** — `splunk.stop` (existing Splunk control operation), hot buckets, fishbucket, `etc/` and anything changed since pass 1, then `splunk.start`. Downtime ≈ time to copy hot buckets and the delta, estimated in the plan. Alternatives: a filesystem snapshot (LVM, ZFS, btrfs) when present, or *live without hot buckets* (no downtime; data since the last roll is missing and listed). Forced hot-bucket rolls are **not** used: Splunk's documentation says they permanently lower search performance | Same version, same architecture, same `SPLUNK_HOME` path by default. Owner and group `splunk` created or mapped. Index paths outside `SPLUNK_HOME` restored to the same paths, or remapped in `indexes.conf` with the engineer's confirmation. `splunk.secret` only if approved (§8) | Splunk starts; `btool check` has no new errors; each index in the manifest exists; per-index event counts and time ranges (`| tstats count where index=* by index`) match the manifest within the hot-bucket window; saved searches and dashboards present; a sample search returns events. License: the report reminds the engineer to check their license terms — OpsX doesn't judge licensing |
| `postgresql` | `pg_dumpall --globals-only` (roles) + `pg_dump -Fc` per database, run as `postgres` (or `docker exec` for a container) | Application-consistent (the database's own snapshot); no downtime | Into the same or a newer major version: `pg_restore` into a new or empty database only. An existing non-empty database stops the step | Database and table counts, row counts of the largest tables, `pg_restore --list` matches |
| `docker` | Compose projects (files and `.env` from the `com.docker.compose.project.working_dir` label); image references with digests; `docker image save` only for images with no registry source (local builds); named volumes from `/var/lib/docker/volumes/<v>/_data`. A database detected inside a container uses that database's adapter instead of copying its volume | Live by default (crash-consistent, marked). Optional quiesce: stop the compose project during capture, as a listed downtime in the plan | Engine must be present (or `--install-packages`). Images pulled by digest or loaded. Volumes created empty, then filled. Nothing is started until the engineer confirms | Containers running, health checks passing, published ports listening |
| `opsx` | `pg_dump -Fc` of the OpsX database (as `opsxctl backup`), `deploy/docker-compose.yml`, the version, `deploy/.env` **without** `OPSX_MASTER_KEY` unless approved | Application-consistent | `opsxctl init` on the destination with the supplied master key, restore the dump, start | `/api/health` ok; `opsxctl activity-verify` passes; one stored secret decrypts (proves the master key matches); sign-in works |

**Never captured as a restorable item** (listed in the manifest as excluded, with reasons): `/proc`, `/sys`, `/dev`,
`/run`, `/tmp`, `/var/tmp`, caches, swap, `/boot` and the kernel, `/etc/fstab`, `/etc/machine-id`, the hostname,
network config (netplan, ifcfg, NetworkManager), `cloud-init` state, cloud agents (SSM agent registration, Azure or GCP
guest agents), SSH host keys (decision A5) and OpsX's own agents. The manifest keeps the old values *as reference*,
so the engineer can see what the old server had.

## 7. The two export methods

| | A. Portable environment package (primary) | B. Full server image (secondary) |
|---|---|---|
| What | Applications, configuration, data, logs, metadata, through adapters | The whole disk or machine image |
| Destination | Any compatible Linux, any provider or on-premises; can differ in hardware and network | A destination that accepts that image format, with compatible drivers and boot |
| Portability | High for supported adapters; reported per component | Low across providers: drivers (NVMe, ENA, virtio), boot mode, cloud-init, network names and licenses differ |
| Phase 6 | Built in P6.2–P6.8 | **Advice only in Phase 6** (decision A8). On AWS, the existing AMI action creates an image and AWS can export it to VMDK, VHD or RAW, but that needs a `vmimport` role and an S3 bucket — an IAM change and a cost, so not without approval. A generic offline image (`qemu-img` from a rescue boot) is documented, not automated |

OpsX recommends A unless the destination is the same hypervisor or cloud family, and says why in the plan.

## 8. Encryption and key recovery

**Choice: the `age` format (`age-encryption.org/v1`, specified at c2sp.org/age) with X25519 recipients.**

- `age` is authenticated encryption: a random file key per file, payload in ChaCha20-Poly1305 chunks (64 KiB), and a
  header MAC. A changed byte fails decryption instead of giving altered data. It streams, so terabytes never need
  to fit in memory.
- **It is a published standard with several independent implementations** (Go, Rust, others). A package stays
  decryptable with the stock `age` tool even if OpsX and our restore utility were both gone. This is the deciding
  reason against our own AES-GCM container: OpsX's `secretbox` format is fine for its database but would make every
  package depend on our code.
- Alternatives considered: OpenSSL `enc` (no authenticated mode for streams — rejected); GPG (works, but complex key
  handling and an older design); Python `cryptography` (a pip dependency on every server, and still our own format).

**Keys:**

1. **Recovery keys are created offline by the owner's engineers** (`age-keygen`, or `opsx-restore keygen`). Only the
   **public** key is registered in OpsX. **OpsX never holds a private recovery key**, so a compromise of OpsX or of its
   database can't decrypt any package. Losing OpsX loses nothing needed for a restore.
2. Every package is encrypted to **at least two recipients** by default: the primary recovery key and a break-glass
   key, both stored apart from each other (for example a password manager, and a sealed printout or hardware token).
   One lost key is not a lost environment.
3. **Secret classes** (essential application secrets such as `splunk.secret`, `OPSX_MASTER_KEY` and `.env` files;
   credentials such as cloud, kube, `.pgpass` and `.netrc` files; private keys such as TLS, SSH, and Splunk
   certificates' keys) are **excluded by default**. Each class can be included only by an explicit choice in the plan
   — which raises the operation's risk to *high* — and goes into `secrets/<class>.age`. That file can use a separate
   recipient list (for example only the security lead's key), so the person restoring data doesn't automatically get
   every secret. When a class is not included, the manifest says what the restore must ask for, and the restore
   utility prompts for it (from a TTY or a file, never from the command line, never logged).
4. **Masked values never enter a package.** The agent reads raw files; nothing from the file reader is reused.
5. **Signature:** OpsX signs `PACKAGE.json` with its existing Ed25519 proof key, whose public key is printed in the
   recovery kit. Encryption proves only that a package was made *for* the recipient key (anyone with the public key
   can create one); the signature proves it was made *by* this OpsX. Without OpsX, the engineer verifies with
   `openssl pkeyutl -verify -rawin` using the printed key.
6. **Rotation:** new packages use the new public key. Old packages need the old private key until they expire, so
   retiring a key is blocked while any unexpired package depends on it (OpsX knows which packages use which key
   fingerprint).
7. **Proof that keys work:** the readiness view shows when someone last proved, with a test package, that they can
   decrypt with each key (evidence level L2, §10). A key nobody has used in 90 days is flagged.

Never logged: file keys, private keys, secret values, presigned URLs (logged as "URL issued, expires …"), upload
tokens.

## 9. Large-data transfer and storage

**Pipeline on the source:** `tar` (one stream per component) → `zstd -T0 -3` (skipped for data that's already
compressed, such as Splunk `rawdata/journal.zst` or `.gz`, to save CPU) → `age -r … -r …` → split into parts →
SHA-256 per part → upload → delete the local part after the store confirms its size and checksum.

- **Staging space:** at most two parts (≈ 2 GiB by default) plus margin, never the whole package. `prepare` checks
  free space and refuses with the numbers if there isn't enough. Splunk's own minimum free space is never touched:
  the check also keeps the partition above Splunk's `minFreeSpace`.
- **Resume:** the agent writes a checkpoint after each confirmed part (component, part index, byte offset into the
  tar stream, part hash). After an interruption — agent crash, reboot or network loss — `start` resumes at the next
  part: the tar stream is regenerated and skipped forward to the offset. This works for immutable data (Splunk
  buckets, `pg_dump` output files written first to staging when small enough). For live file trees that changed in
  between, the component is restarted and the report says so. Retries: 5 per part, exponential back-off; after that,
  the job stops as `failed` with the completed parts kept for a resume.
- **Rate limit:** a token-bucket limit in the uploader (default 50 MB/s, set per server and per schedule), plus `nice`
  and `ionice -c3`.
- **Estimate first:** discovery measures sizes with bounded `du` runs per candidate folder (time-limited; when a limit is
  hit the estimate is marked "at least …"), Splunk index sizes from the index paths, and database sizes from the
  database. The plan shows the estimated size, time at the rate limit, staging needed and store quota left.
- **Progress:** `status` returns small JSON (component, bytes done, estimated total, parts done, current rate, last
  error), which OpsX polls every 15 s over the control channel and shows as stages.
- **Nothing is dropped to make an export fit.** A store quota or space problem fails the plan before the export
  starts. A component that fails mid-way makes the package `incomplete` (kept, labelled, never "complete"), unless the
  engineer cancels it.

**Stores** (decision A3):

| Store | How data gets there | Notes |
|---|---|---|
| **OpsX-local** (Docker volume `recovery_store`) | The agent PUTs parts over HTTPS to `/api/recovery/uploads/<job>/<part>` with a one-job upload token (random, hashed in the DB, expires with the job, valid only for that job's part names, size-capped) | Simplest; needs the source to reach OpsX's web port (decision A4). Labelled **"same host as OpsX — not off-site"**. It isn't a disaster-recovery location for OpsX itself |
| **S3-compatible bucket** (AWS S3 or any S3-API store: MinIO, Wasabi, Backblaze B2, Cloudflare R2, Ceph, on-premises) | OpsX issues presigned PUT URLs per part (15 min); the agent uploads directly. Multipart for parts above 100 MiB. OpsX keeps the bucket credentials encrypted (`secretbox`); the source never sees them | **Recommended off-site location**, preferably at a different provider than the servers it protects, so one provider's outage doesn't take both. Engineers can fetch packages with `aws s3`, `rclone` or the provider's console with their own credentials, with no OpsX involved |
| **Folder on the source** (a mounted second disk, NFS or SMB) | The agent writes the parts there | For huge datasets or networks without egress. OpsX records the package but can't serve downloads; the engineer moves it |

**Download** (Recovery Packages):

- Small packages stream through the API with HTTP Range support, so an interrupted download resumes.
- Large ones get a **download kit**: `fetch.sh` containing presigned GET URLs (expiring in 1–24 h, chosen at download
  time), `sha256sums`, and the restore utility.
- Every download needs the download role, a recent MFA check (step-up within 10 minutes), and writes an audit entry
  with who, which package, which parts and the expiry.

**Retention:** per store and per schedule (for example 7 daily, 4 weekly, 3 monthly). Expiry deletes the parts as a
logged system action. Deleting a package by hand is an admin action with confirmation. Packages referenced by an open
restore test or incident are held. The retention job never touches anything outside the package prefixes OpsX created.

## 10. Standalone restoration

`opsx-restore` is one Python 3 zipapp, standard library only (Python ≥ 3.8; present on Ubuntu, Debian, RHEL-family
and Amazon Linux base images — decision A12). It calls `age`, `tar` and `zstd`. When those tools are missing it says
how to install them, and with `--install-tools` it uses the distribution's package manager after confirmation.
`README-RESTORE.md` also documents a **manual** restore with plain `age` and `tar` commands, so even the utility is
optional.

```
opsx-restore verify   <pkg>                     # signature + every part's SHA-256; no key needed
opsx-restore unlock   <pkg> -i key.txt          # decrypts manifest.age into a root-only work folder
opsx-restore inspect  <pkg>                     # what is inside, sizes, consistency, secrets needed, warnings
opsx-restore plan     <pkg> [--only splunk]     # DRY RUN against this server: OS, arch, versions, free space,
                                                #   ports, users, existing paths → plan.json + readable plan
opsx-restore apply    <pkg> --plan plan.json    # does exactly plan.json; asks before each component
opsx-restore check    <pkg>                     # post-restore checks only (repeatable)
opsx-restore report   <pkg>                     # recovery report (JSON + text), any time
```

**The 12 steps the owner asked for:** 1 `verify`; 2 `unlock`; 3–4 `plan` inspects the OS, dependencies and resources
and checks compatibility; 5 `plan` prints every intended change; 6–8 `apply` restores data, ownership and permissions,
and applies compatible configuration; 9 secret prompts; 10 starts the services listed in the plan, only after
confirmation; 11 `check`; 12 `report`.

**Safety rules:**

- **Never overwrites.** A target path that exists and isn't empty stops that component. `--move-aside` renames it to
  `<path>.pre-restore-<time>` (explicit, per component, recorded) — nothing is deleted. Databases restore into new or
  empty databases only. `/etc` is merged as described for the `linux` adapter.
- **Refuses** when the architecture differs (x86_64 vs aarch64 for binaries such as Splunk), when there isn't enough
  space, or for a newer package format major version. **Warns**, with an explicit choice, on a different
  distribution or an older OS.
- **Journal:** `/var/lib/opsx-restore/<package-id>/journal.json` records each step (planned, started, done, failed,
  skipped). Running `apply` again resumes and never repeats a done step. That's how restores stay repeatable and
  partial failures stay visible.
- **Report honesty:** the report lists, per component: restored / restored with warnings / failed / skipped, plus the
  checks with their results. **Its summary is "recovered" only if every selected component restored and its checks
  passed.** Otherwise it says "partially recovered" or "failed", with the reasons.
- Runs as root on the destination (it creates users and restores ownership). It needs no network, except to install
  missing packages or pull Docker images, which it asks for first.

**Evidence levels** (recorded in OpsX per package and per server):

| Level | Proves | Who can produce it |
|---|---|---|
| L0 Backup exists | Parts are stored | OpsX, after upload |
| L1 Integrity | Signature valid; each stored part's size and SHA-256 match `PACKAGE.json` | OpsX, scheduled re-hash; no key needed |
| L2 Decryptable | The manifest and every part decrypt with a holder's key | Engineer runs `opsx-restore verify --decrypt`, imports the report |
| L3 Infrastructure restored | Files, users, services and databases restored on a test server | Engineer's `apply` report |
| L4 Application verified | The adapter's checks pass (e.g. Splunk indexes and counts match the manifest; a search works) | Engineer's `check` report, or OpsX checks the test server itself if that server is registered in OpsX |

The restore report is JSON carrying the package id, the utility version, the destination's facts and every check. It's
imported in OpsX as **engineer-submitted evidence**, with who imported it. OpsX can't verify a destination it can't
see, and says so. **"Recoverable" in the UI requires L4 on a package of that server no older than the retention
period, with the package itself still L1.**

## 10a. Emergency recovery

When a source server is gone, OpsX never tries a fresh export. The Recovery workspace answers "what can I restore
from, right now?":

- the newest package per component, its evidence level, its age and its store;
- a one-click **recovery kit** (fetch script, utility, README, which key is needed).

If OpsX itself is gone, the engineer uses the store directly: list the bucket, run `opsx-restore verify`, and so on.
The README in every package is enough. OpsX's own packages must be stored **outside the OpsX host** (an S3-compatible
store); the UI refuses to call OpsX recoverable from an OpsX-local store.

## 11. Security and access model

| Action | Roles (default) | Extra |
|---|---|---|
| See the Recovery workspace, packages and readiness | Engineer, SOC lead, admin (never viewer) | Per-server `view_roles`, like file access |
| Install or enable the agent on a server | Admin | Server-side paste, like the file reader |
| Run discovery | Engineer, SOC lead, admin | Audited; read-only |
| Request an export (`recovery.export` operation) | Engineer, SOC lead, admin | Risk: low (no secrets, no downtime), medium (live copy of a service with crash-consistent parts), high (includes a secret class, or stops a service). Production environments: high, plus a change request |
| Approve an export | SOC lead (not the requester) | ADR-0013 Admin Override only in permitted non-production environments, never for high risk |
| Download a package or kit | SOC lead, admin (`download_roles` per server) | MFA step-up within 10 min; links expire; audited |
| Manage recovery keys, stores, schedules, retention | Admin | Approving a schedule is a standing change request reviewed by a SOC lead (decision A7) |
| Delete a package | Admin | Confirmation; audited; blocked while it is the only L4 point for a server |
| Import a restore test report | Engineer, SOC lead, admin | Recorded as engineer-submitted evidence |

Further rules: the API never returns key material or credentials, and redacts storage settings; upload tokens are
stored hashed; presigned URLs never reach logs or the audit log; temporary files on the source are created in a 700
folder and removed after each confirmed part and at job end (`cleanup` also removes leftovers of failed jobs). Secure
deletion on SSDs and journaling filesystems can't be guaranteed by overwriting, so the design relies on encrypting
before anything touches disk: staging only ever holds ciphertext.

## 11a. User interface

**Place:** a new workspace **Infrastructure › Recovery** (`/recovery`). The AWS-native Backup & DR page stays where it is
and is linked from here as "Cloud snapshots (AWS)". A server's own page gets a **Recovery** section: readiness, last
package, "Export this server". One home per object, as in the AWS rebuild (decision A11).

**One page, one question: "Can each server be recovered, and from what?"**

```
┌ Recovery ───────────────────────────────────────── [Export a server] ┐
│ ● 3 servers recoverable · 1 backed up, not proven · 2 not protected   │
│ [Readiness]  Packages  Protection  Tests        (switch, not tabs)    │
├───────────────────────────────────────────────────────────────────────┤
│ opsx-splunk-01   Recoverable · L4 · 2 d ago · next backup 02:00       │
│ opsx-platform    Backed up · L1 · not restore-tested   [Plan a test]  │
│ web-03           Not protected · agent not installed   [Set up]       │
└───────────────────────────────────────────────────────────────────────┘
```

- **Export a server:** 4 steps, in a full-page flow.
  1. **Server** — only servers with the agent; others show "set up first".
  2. **Review** — OpsX runs discovery and shows plain cards: *What will be included* (per component, with size);
     *What can't be captured* (with reasons); *Service impact* ("Splunk stops for about 4 minutes during the second
     pass"); *Secrets* (each excluded class with what the restore will ask for); *Compatibility* (the destination needs
     Ubuntu ≥ 22.04 or RHEL ≥ 9, x86_64, ≥ 180 GB free). Advanced options (part size, compression, rate limit, store,
     extra folders) stay behind one "Advanced" disclosure.
  3. **Approve & export** — "Request export" creates the operation; once approved, one progress view with stages:
     *Preparing → Copying live data → Short stop (Splunk) → Finishing → Checking package*, each with bytes and time
     remaining.
  4. **Download** — the kit, the instructions, and the integrity result. It says plainly: "Exported. Not yet proven
     recoverable — run a restore test."
- **Packages:** source, created, size, included workloads, consistency, integrity (L1), restore test (L2–L4),
  download, restore instructions.
- **Protection:** per-server schedule, retention, store and quota.
- **Tests:** test history with evidence level, destination description and report.
- States: no agent anywhere (set-up steps); loading; API error; stale (discovery or integrity check older than its
  interval); store not reachable ("not connected" — integration down is not a server problem). Status always has an
  icon and words, never colour alone. It works at 375 px.

**CLI:** `opsxctl recovery servers | discover <server> | plan <server> | export <server> | status <job> |
packages | download <pkg> | import-report <file>`. It uses the same API with the same roles and audit.

## 12. Data model (one migration, P6.2–P6.3)

`recovery_agents` (server, connection, enabled, view/download roles, agent version, last discovery and summary) ·
`recovery_keys` (name, age public key, fingerprint, role primary/break-glass/secrets, created by, retired at) ·
`recovery_stores` (kind, settings, sealed credentials, quota, retention policy, off-site flag) · `recovery_plans`
(server, inventory hash, plan JSON, options, risk, operation id) · `recovery_packages` (server, plan, store, prefix,
format version, state, sizes, part count, consistency summary, key fingerprints, signature, created and expiry) ·
`recovery_parts` (package, component, index, bytes, SHA-256, stored at, last verified) · `recovery_jobs` (package,
state, stage, progress, checkpoint summary, error, upload token hash) · `recovery_schedules` · `recovery_tests`
(package, level, result, report JSON, destination facts, imported by, time).

The Activity Log carries every state change. No seeded rows.

## 13. Decisions that need the owner's approval

| # | Decision | My recommendation | Trade-off |
|---|---|---|---|
| A1 | New server-side dependencies: `age` and `zstd` from distribution repositories (Ubuntu ≥ 22.04, Debian ≥ 12 and EPEL have `age`), or a pinned `age` release binary checked by SHA-256 where the repository lacks it | Approve | A standard, independent format that can be decrypted without our code, against one more package per server |
| A2 | The export agent runs as root: via SSM (which runs as root) or via SSH as `opsx-recover`, with a sudoers rule for exactly `/usr/local/bin/opsx-recover` | Approve, with the §4 limits | Complete data, against a privileged agent. The limits (no content back to OpsX, signed plans, local `ROOTS`/`DENY`) are what make it acceptable |
| A3 | Stores: OpsX-local first (no cost); S3-compatible next. Which provider and bucket is yours to choose | Approve both; choose an off-site bucket before calling anything recoverable | A bucket costs money (small for the lab) and is an outside service |
| A4 | Network: for OpsX-local, the source must reach OpsX over HTTPS. Today `OPSX_BIND` is `127.0.0.1`, so in the lab this means binding OpsX to the private address behind a security-group rule limited to the VPC, or using the S3 route instead | Lab: S3 route, or a VPC-only bind — your call | A network change on the OpsX host |
| A5 | Secret defaults: all secret classes excluded; `splunk.secret` and `OPSX_MASTER_KEY` offered as opt-in into `secrets/*.age` with their own recipient; SSH host keys excluded (b: may the plaintext `PACKAGE.json` name the source server?) | Approve | Safer default; a restore without `splunk.secret` means re-entering stored Splunk passwords |
| A6 | Splunk default method: two passes with a short approved stop | Approve; offer "live, without hot buckets" as the no-downtime choice | A few minutes' downtime against missing the newest events |
| A7 | Scheduled backups run under one approved standing change per schedule, with no approval per run | Approve | Without it, nightly backups would wait for a person every night |
| A8 | Full server images: advice only in Phase 6; the AWS image export (needs a `vmimport` IAM role, an S3 bucket and their cost) is a later, separate approval | Approve | Keeps Phase 6 provider-neutral and IAM-neutral |
| A9 | Lab resources for §14: a second Ubuntu EC2 (same size as `opsx-splunk-01`, t3.large, running only during tests, then terminated), a server outside AWS (yours: on-premises, your laptop's WSL2, or a small VM at another provider), a RHEL-family VM (Rocky or Alma 9) for Test 3, and an S3-compatible bucket | Approve per test, with costs shown before each | Real money, small: hours of compute plus GBs of storage and transfer. AWS charges for data transfer out to the internet, which applies to Test 2 |
| A10 | Downloads need SOC lead or admin + MFA step-up; links expire within 1–24 h | Approve | Friction in an emergency, against a package being one of the most sensitive things OpsX handles |
| A11 | New nav item Infrastructure › Recovery; AWS Backup & DR is linked from it | Approve | One more nav item |
| A12 | The restore utility needs Python ≥ 3.8 on the destination (with a manual `age` + `tar` path when it isn't there) | Approve | A static binary (for example Go) would remove the need, but adds a new toolchain to the repo |

Open questions for you: the size of the Splunk data on `opsx-splunk-01` that must fit (I'll measure it read-only
during P6.2); which outside location you want for Test 2; whether OpsX's own production install should be protected
in Phase 6 or only in the lab.

## 14. Lab acceptance tests (P6.8)

Pass criteria are what the restore report and OpsX record, not what the archive looks like. The tests use the real lab
Splunk `opsx-splunk-01` (Ubuntu, AWS eu-north-1), never reset its data, and stop it only through an approved
`splunk.stop` inside the export operation.

| Test | Steps | Pass when |
|---|---|---|
| **1 Same OS** | Export `opsx-splunk-01` (two-pass). Launch a fresh Ubuntu of the same version on a new EC2, not registered in OpsX. Copy the kit by hand (`fetch.sh`). Run `verify → unlock → plan → apply → check → report`. Import the report | L4: Splunk starts; every index in the manifest exists; per-index event counts and earliest/latest times match the manifest (allowing only the documented hot-bucket window); saved searches, dashboards and apps present; a BOTSv3 search returns the same count as on the source; the report says "recovered". Downtime on the source matched the plan's estimate (±50 %) |
| **2 Different provider** | Same package, restored on the outside server from Test 1's list (no AWS access, no OpsX connection) | Same as Test 1; `README-RESTORE.md` was enough without OpsX |
| **3 Different distribution** | Restore on Rocky/Alma 9 | `plan` warns about the distribution change before anything is done; Splunk (same architecture) and the data restore; `linux` adapter differences (package names, firewall tool) are reported, not forced; the report honestly lists what wasn't applied. "Partially recovered" is an acceptable *honest* result here if documented |
| **4 Emergency** | After Test 1's package exists: stop the source EC2 (owner action) or block OpsX's access to it. Restore from the stored package only | The workspace still shows the package, its levels and the kit; no step needs the source; restore passes as in Test 1 |
| **5 OpsX recovery** | Export the lab OpsX (`opsx` adapter) to an off-host store. On a fresh server: `opsxctl init` with the supplied master key, restore | `/api/health` ok; `activity-verify` passes; a stored connection secret decrypts; sign-in works; the master key never appeared in any log, and it isn't in the package unless approved |
| **6 Security and reliability** | (a) flip one byte in a part, and separately edit `PACKAGE.json`; (b) `unlock` with a wrong key and with no key; (c) export and download as a viewer, as an engineer without approval, and by an engineer approving their own request; (d) kill the network mid-upload, then reboot the source mid-export; (e) export a server with an unknown application; (f) restore onto a server where `/opt/splunk` exists; (g) review the audit log; (h) make one Splunk check fail on purpose (e.g. remove an index folder before `check`) | (a) `verify` names the bad part and the changed index, and stops; (b) a clear error with no partial output; (c) all blocked and audited; (d) the job resumes from its checkpoint, and the package checksums still pass; (e) labelled "files only — not verified"; (f) the component stops until `--move-aside`; (g) every plan, approval, export, download and import is present with its actor; (h) the report says "partially recovered" or "failed", never "recovered" |

## 15. Milestones and dependencies

| Stage | Delivers | Depends on | Size (sessions) |
|---|---|---|---|
| **P6.1** Audit and architecture | This document → after approval, **ADR-0016** (recovery packages) | — | done when approved |
| **P6.2** Discovery | Agent skeleton + installer + SSM document; `discover`/`inventory`; the `linux`, `splunk`, `postgresql` and `docker` detectors; inventory API and a read-only "what's on this server" view; the migration | A1, A2 | 2–3 |
| **P6.3** Export engine | Planner; `recovery.export` operation; streaming pipeline, parts, checkpoints, resume, rate limit; OpsX-local store, upload tokens; `PACKAGE.json` + signature; the `files` and `linux` adapters | P6.2, A3, A4, A5 | 3–4 |
| **P6.4** Restore utility | `opsx-restore` (verify, unlock, inspect, plan, apply, check, report, journal) + README; manual path documented | P6.3 format frozen | 2–3 |
| **P6.5** Application adapters | Splunk (two-pass, with the Splunk control operation), PostgreSQL, Docker, OpsX; their restore and checks | P6.3, P6.4, A6 | 3–4 |
| **P6.6** Backup protection | S3-compatible store, presigned URLs, schedules (standing change), retention, L1 re-hash job, Splunk bucket-level incremental (new buckets only); files stay full | P6.3, A3, A7 | 2–3 |
| **P6.7** User experience | Recovery workspace, export flow, packages, protection, tests, server section, CLI | P6.3 (P6.5/6.6 surface as they land) | 2–3 |
| **P6.8** Lab verification | Tests 1–6, evidence in `docs/progress/`, runbook `docs/runbooks/recovery.md`; adapters that pass are marked "verified" | everything, A9 | 2–3 |

Order: P6.2 → P6.3 → P6.4 → P6.5. P6.7 starts with P6.3 and grows. P6.6 can start once P6.3 lands. Test 1 can run as
soon as P6.5's Splunk adapter exists. **Phase 6 is complete only when the §14 tests pass and their evidence is written —
not when the code is.**

## 16. Risks and limitations (stated plainly)

- **Root agent.** It is the largest new trust. Mitigated (§4), not removed.
- **Live copies are crash-consistent at best.** Every such component is labelled; databases use their own tools.
- **Different distributions.** Binaries, package names, service managers and paths differ. The utility reports and
  asks; it can't guarantee a cross-distribution restore of every application. Test 3 will document what happens.
- **Splunk:** same version and architecture only. Clustered indexers are out of scope (Splunk recommends Professional
  Services for single-copy backups of clusters); single-instance and standalone indexers are in. License terms are the
  owner's to check.
- **Size and time:** a multi-terabyte first export takes hours at a safe rate. Incremental for Splunk buckets reduces
  later runs; general files stay full in Phase 6.
- **Secure deletion** on SSD and cloud disks isn't guaranteed by overwriting; staging holds only ciphertext.
- **Key loss = data loss.** OpsX can't recover a package if every recipient key is lost. This is the price of OpsX
  never holding those keys; two recipients and the L2 key proofs reduce it.
- **Unknown applications** are never claimed restorable.
- **Costs:** storage (per GB-month, depends on the provider), data transfer out of AWS for cross-provider tests and
  downloads, and lab compute while tests run. Each is shown to you before it is incurred; nothing paid is created
  without your OK.

## Sources (checked 1 Dec 2026)

- Splunk, *Back up indexed data* (Splunk Enterprise 9.x–10.x): warm and cold buckets can be backed up while Splunk
  runs; hot buckets need a snapshot or a stop; forced rolls lower search performance. Confidence MEDIUM (I read search
  summaries of the official page across versions; I'll read the full page for the installed version in P6.5).
  <https://help.splunk.com/en/splunk-enterprise/administer/manage-indexers-and-indexer-clusters/9.4/back-up-and-archive-your-indexes>
- C2SP, *age-encryption.org/v1* specification: X25519 recipients, header MAC, payload in 64 KiB ChaCha20-Poly1305
  chunks, multiple implementations. Confidence HIGH on the format, MEDIUM on distribution package availability (to be
  checked on each lab OS in P6.2). <https://github.com/C2SP/C2SP/blob/main/age.md>
- Repository: the files named in §1 (read 1 Dec 2026).
