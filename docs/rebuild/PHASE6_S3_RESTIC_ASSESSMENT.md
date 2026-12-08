# Phase 6 rework: backup to S3 with Restic (technical assessment)

Status: **assessment only, nothing built.** Date: 2026-12-08. Confidence is given per claim (HIGH = checked in code
or official docs, MEDIUM = one or secondary source, LOW = estimate).

Target experience: **Select application → Back up → Saved to S3 → Retrieve anywhere compatible.**

---

## 1. What already exists in OpsX (HIGH: read from the tree, branch `rebuild/opsx-v3` @ ed0e6d5)

| Area | What it is | Where |
|---|---|---|
| Discovery | Splunk, PostgreSQL, Docker (containers, volumes, images), Wazuh, OpsX installs, generic folders; OS, packages, mounts, sizes, sensitive files | `deploy/recovery/recover.py` (discovery part) |
| Application adapters | Per app: which folders, which DB dumps, which images; consistency modes (`live-no-hot`, `live`, `two-pass`, stopped); exclusions reported (hot buckets) | `recover.py` (streams), `server/src/recovery/planner.ts` |
| Completeness checks | Each stream checked before it counts (tar read-through, `pg_restore --list`, zstd test); missing component → not "complete" | `recover.py` (`TAR_CHECK`, `PG_LIST_CHECK`, `ZSTD_CHECK`) |
| Signed plans | OpsX signs every plan (Ed25519); the agent runs only signed plans | `recover.py`, `server/src/recovery/protocol.ts` |
| Execution channel | SSM document `OpsX-RecoveryExport`, agent install/update | `deploy/recovery/OpsX-RecoveryExport.ssm.json`, `install.sh`, `server/src/recovery/channel.ts`, `install.ts` |
| Jobs, schedules, approvals, audit | Job states, per-server busy check, standing policy (approve once), Admin Override, audit entries, expiry of temp packages | `server/src/recovery/jobs.ts`, `tick.ts`, `exports.controller.ts` |
| Encryption | `age`, OpsX holds only **public** recovery keys; owner keeps the private key | `recover.py`, recovery keys panel |
| Package format | `opsx-recovery/1`: parts + manifest + `APPLICATION.md` + checksums; standalone `opsx-restore` script | `recover.py`, `deploy/recovery/opsx-restore`, `README-RESTORE.md` |
| Stores | OpsX temporary store (upload port 5181), "keep on the server" folder | `server/src/recovery/store.ts`, `web/nginx.conf` |
| UI | Application cards: Back up now, Export, History, Schedule; Advanced section | `web/src/app/pages/RecoveryExport.tsx`, `Recovery.tsx` |
| Connection command | Finds servers, creates/updates IAM roles via a CloudFormation stack, installs/updates agents, repairs | `deploy/connect/connect.py`, `iam-template.json` |
| Tests | Throwaway-stack flow test, export test, reconnect test | `deploy/recovery/test-*.sh`, `deploy/connect/test-reconnect.sh` |

What is **missing** today: incremental backups, deduplication, central object storage, retention coordinated with
storage, and retrieval without going through OpsX or the server's disk.

## 2. What we reuse (unchanged or nearly)

- **Discovery and adapters**: they decide *what* to back up and *how to make it consistent*. This is the
  application-aware part Restic does not have. Kept as is; their output changes from "streams into age parts" to
  "paths + dump commands for Restic".
- **Completeness rules**: "never complete if a required component is missing" stays in the agent.
- **Signed plans, SSM channel, agent install/update via the connection command.**
- **Jobs, schedules, standing approvals, Admin Override, audit, per-server busy check.**
- **UI cards** (Back up now / Schedule / Export / History) and the Advanced section.
- **age recovery public keys**: reused to escrow each repository password (section 7), so backups stay readable
  without OpsX.
- **`APPLICATION.md` generator**: reused for every snapshot and every export.

## 3. What we replace, simplify or retire

| Today | Becomes | When |
|---|---|---|
| Own stream writer: zstd + split into parts + age per part | `restic backup` (chunking, dedup, compression, encryption) | Stage 6.3 |
| OpsX temporary store + upload port 5181 | Retired. Data goes source → S3 directly; downloads come from S3 directly | After 6.6 works on Cedar |
| "Keep on the server" folder store | Retired as a backup target (the backup must leave the server to protect it) | After 6.6 |
| Unencrypted lab export | Retired: Restic is always encrypted; the *retrieved* files are plain anyway | After 6.6 |
| `opsx-recovery/1` package | Kept only for existing packages; new portable exports are a plain archive + manifest + `APPLICATION.md` + `checksums.sha256` (section 12 of the request) | 6.6 |
| `opsx-restore` (1,045 lines) | Frozen (reads old packages only). Retrieval becomes `restic restore` / `restic dump` | 6.6 |

Net effect: one backup engine (Restic), one storage (S3), the agent becomes smaller.

## 4. Is Restic the right engine?

**Recommendation: yes** (MEDIUM-HIGH). Current release is 0.19.1 (July 2026)
([restic.net](https://restic.net/blog/2026-07-05/restic-0.19.1-released/)).

| Need | Restic | Confidence |
|---|---|---|
| Incremental + dedup | Content-defined chunks; unchanged data not stored again | HIGH |
| Compression | Yes (repository format v2, since 0.14) | HIGH |
| Client-side encryption | Yes, always on (AES-256 + Poly1305) | HIGH |
| S3, temporary credentials | Yes; `AWS_SESSION_TOKEN` supported; instance role works if no keys given | MEDIUM (docs + forum) |
| DB dumps without temp files | `backup --stdin-from-command` (since 0.17), fails the snapshot if the dump fails | HIGH ([changelog](https://git.0l.de/Mirrors/restic/raw/branch/master/changelog/0.17.0_2024-07-26/issue-4251)) |
| Interrupted backups | Re-run uploads only what is missing (index written periodically) | HIGH ([FAQ](https://restic.readthedocs.io/en/stable/faq.html)) |
| Retention | `forget --keep-* ` + `prune`, per tag/host | HIGH |
| Integrity | `check`, `check --read-data-subset=N%` | HIGH |
| Progress / numbers | `--json` progress lines and a summary (files, bytes processed, data added) | MEDIUM (field names to verify on 0.19) |
| Linux and Windows retrieval | Static binaries for both; `restore` and `dump --archive tar|zip` | MEDIUM |

Limits we must design around (HIGH):
1. **Symmetric key.** The writer needs the repository password, so a server can read its own backups. Acceptable:
   it already holds that data. It must never hold another server's password.
2. **No write-only mode on S3.** "Append-only" means IAM that allows delete only on `locks/`. `PutObject` can still
   overwrite objects. Real protection needs S3 versioning or Object Lock, or a separate account (production).
3. **Not application-aware.** Our adapters stay in charge of consistency (Splunk buckets, DB dumps).
4. **Prune needs delete rights.** It must run with a different identity than backups.

Alternatives considered: **Kopia** (similar features, more moving parts, less familiar), **Borg** (no native S3),
**keep our engine** (would mean building dedup/incremental/retention ourselves). None is better for this scope.

## 5. S3 and IAM architecture

### Layout (bucket `opsx-backups-lab-2026`, eu-north-1)

```text
repos/<customerId>/<serverId>/<appKey>/          one Restic repository per application
escrow/<customerId>/<serverId>/<appKey>.age      repository password, encrypted to the owner's age recovery keys
exports/<customerId>/<serverId>/<exportId>/      temporary portable exports (lifecycle expiry: only this prefix)
README.txt                                       how to retrieve without OpsX
```

IDs are stable UUIDs, never names (renames don't move data). **One repository per application** because:
- storage per application is exact (repo size),
- the three backup types (config/data/complete) share one repo, so a config file stored by "complete" is not
  stored again by "config" (dedup across types),
- retention, checks and access are per application.
Cost: no dedup *between* servers (small: only the Splunk program files would repeat, ~1–2 GB each; LOW).

### Identities (no permanent access keys)

OpsX's server already uses its EC2 instance role. It issues **short-lived STS sessions** per job:

| Role | Used by | Allowed (only under one repo prefix) |
|---|---|---|
| `OpsXBackupWriter` | the source server, per backup job | Get, Put, List; Delete **only** on `locks/*` |
| `OpsXBackupReader` | an engineer's retrieval command | Get, List |
| `OpsXBackupMaintainer` | OpsX itself (forget, prune, check, stats) | Get, Put, List, Delete |

- **Two layers scope each session**: the session policy OpsX writes (prefix of that one application), **and** a
  session tag `customer=<id>`. The role's own policy allows only `repos/${aws:PrincipalTag/customer}/*`, so a bug
  in OpsX still can't reach another customer.
- **1-hour limit.** Because OpsX's own credentials are a role, these sessions are "role chaining" and last at most
  one hour (HIGH, [AWS](https://repost.aws/knowledge-center/iam-role-chaining-limit)). Fine for config backups and
  incremental runs. A first full data backup that runs longer stops with "expired". OpsX then issues a new session
  and re-runs it, and Restic continues from what was already uploaded. The job shows "resuming", not failed.
- **Bucket policy**: deny any request not over TLS; allow only the three roles (plus the account root for the
  owner's break-glass access). Block Public Access is already on.
- **Instance roles are not used for S3.** In the lab, Aster and Cedar sit in one AWS account and share the role
  the connection command created. That role can't keep them apart, so per-job sessions are the only clean way.

### Production

A separate backup account owns the bucket (with versioning, optionally Object Lock in governance mode). The roles
live there and trust the OpsX account. Losing a source account doesn't touch the backups.

## 6. Direct retrieval without OpsX

**A. Download (to a laptop).** The source server (or OpsX's maintainer session, decided at build time) writes
`restic dump --archive zip|tar` into `exports/…` once. OpsX then gives a **pre-signed link**. The file goes S3 →
laptop, never through OpsX. The link is valid only while its signing session lives (≤1 h to *start* the download).
A new link costs one click. The export is deleted by a lifecycle rule (default 7 days).

**B. Retrieval command (another machine, Linux or Windows).** OpsX generates one command (bash or PowerShell). It:
1. downloads the pinned Restic release from GitHub and checks its SHA-256 (the hash is in the command),
2. uses a 1-hour **read-only** session for that one repository plus the repository password,
3. runs `restic restore <snapshot> --target <folder>`. A re-run skips files already restored.
It installs or configures nothing. The password is useless after the session expires, because only the bucket holds
the data.

**C. Export to external storage.** The same as A, but written to a storage the admin added (another S3 bucket for
now). Only on request, and the temporary size is shown before starting. No duplicate is kept after the copy.

**Without OpsX at all (OpsX lost).** The owner uses their own AWS admin access plus the age private key. They decrypt
`escrow/…/<app>.age` to get the password, then run the same Restic commands. `README.txt` at the bucket root says how.
This has to be tested (Stage 6.8).

Cross-platform honesty: files restored on Windows lose Unix owners and permissions, and symlinks may need admin
rights. Splunk bucket files are readable data. Linux binaries and scripts don't run on Windows. `APPLICATION.md`
says this per application. Linux → Windows Splunk migration is **not** claimed.

## 7. Security and customer isolation

- **Encryption**: Restic client-side (always) + TLS + SSE-S3. SSE-S3 alone is not counted as protection.
- **Keys**: OpsX generates one random password per repository and stores it with the existing secret encryption.
  It is escrowed to the owner's age public keys in S3, sent to the agent only inside a signed plan, never logged and
  never returned by the API. Only a retrieval command shows it, and that is audited.
- **Isolation**: separate repository and password per application, plus prefix-scoped sessions, plus customer
  session tags.
- **Accidental deletion**: backup sessions can't delete data; only OpsX's maintainer prunes, and only by policy.
  Lab caveat: versioning is off, so an overwrite would be caught by `check` but not undone (accept for lab only).
- **Unauthorized exports**: export and retrieval need the Engineer role; customer scoping applies; the export is
  audited; sensitive applications (secrets in the backup) need approval each time (existing rule).
- **Restic binary supply chain**: pinned version + SHA-256 check in agent and in retrieval commands.

## 8. Expected AWS costs (eu-north-1)

Prices (MEDIUM: third-party tables, check the AWS page): S3 Standard **$0.023/GB-month**; PUT/LIST ~**$0.005
per 1,000**; upload into S3 free; EC2 → S3 in the same region free; S3 → internet **$0.09/GB** after the free
100 GB/month; STS free.

Request example (10 servers × 11 GB, 7 daily backups):

| Way | Stored | Per month |
|---|---|---|
| 7 full copies, no dedup | 770 GB | ~$17.70 |
| Restic, **assuming 2% daily change and no compression gain** | 110 + 6 × 2.2 ≈ 123 GB | ~$2.85 |
| Restic, assuming 10% daily change | 110 + 6 × 11 = 176 GB | ~$4.05 |

Assumptions (LOW, to be replaced by measured numbers): change rate as stated. Splunk buckets are already compressed,
so compression gain is near zero for data and higher for configs. Requests: 16 MiB packs → ~7,000 PUTs for 110 GB
≈ $0.04. Monthly checks of 5% are negligible.

Hidden-cost risks to check before Stage 6.2:
- If Cedar or Aster reach S3 through a **NAT gateway**, each GB costs about $0.045 extra. A free S3 *gateway
  endpoint* avoids it, but adding one is an infra change, so it needs approval.
- Downloads to laptops cost $0.09/GB beyond the free tier.
- Versioning in production keeps old object versions, so it adds storage.

OpsX will show real numbers per backup: application size, data processed, new data added, repository size
(`restic stats --mode raw-data`), saved vs. full copies, and duration.

## 9. Implementation plan

| Stage | Work | AWS change? |
|---|---|---|
| 6.1 | This document + ADR-0016 amendment 4 (Restic, S3, retirements) | no |
| 6.2 | CloudFormation template for the 3 roles, bucket policy, `exports/` lifecycle; OpsX "Storage" settings: bucket, region, test-connection (write/read/delete a probe under `probe/`), usage | **yes: owner runs it once in CloudShell** |
| 6.3 | Agent 0.4.0: install pinned Restic; adapters output paths + `--stdin-from-command` dumps; `--json` progress → job progress; completeness rules kept; resume on expired session | connection bundle update |
| 6.4 | Backup types config / data / complete as tags; Splunk first (configs, warm/cold buckets, hot excluded and reported, KV Store: `splunk backup kvstore` if it proves safe, else reported as excluded), then PostgreSQL, Docker volumes, Wazuh, OpsX | no |
| 6.5 | Policies: type, frequency, time, retention (`forget --keep-*` by tag), maintenance job (prune weekly, check monthly 5%), storage usage and cost estimate per app | no |
| 6.6 | Download (pre-signed), retrieval command (bash + PowerShell), export to external storage; `APPLICATION.md` + `checksums.sha256` in every export; retire temp store, port 5181, unencrypted export | no |
| 6.7 | "Backup & Export" page: cards grouped by customer → server; 4 actions; settings separate; all 5 page states | no |
| 6.8 | Acceptance on Cedar (section 10) | no |

Restic is a single Go binary of roughly 25–30 MB (LOW, to measure). It is too big for the connection bundle in git, so
the agent downloads the pinned release from GitHub and checks the SHA-256. If a server has no internet access, OpsX
serves the same file.

## 10. Testing strategy

- **Local, no AWS:** a throwaway MinIO container acts as S3 in the existing flow test. It covers backup, second
  backup (small `data_added`), interruption + resume, retention, check, retrieval command, and isolation (a session
  for app A gets AccessDenied on app B). Same pattern as today's `test-opsx-flow.sh`.
- **Unit:** session-policy builder (prefix, tags), plan signing, state machine (queued → running → completed /
  completed with exclusions / failed / cancelled / resuming), retention rules.
- **Real S3, Cedar's Splunk (Stage 6.8), mapped to request section 18:**

| Check | Evidence that proves it |
|---|---|
| Discovery | Cedar's Splunk card shows version, size and paths from the agent |
| Config / data / complete | three snapshots with tags; `APPLICATION.md` lists included and excluded parts |
| Direct to S3 | OpsX network counters flat during the job; S3 object times match the job; only the writer session had write access |
| Second backup small | Restic summary `data_added` ≪ first run |
| Scheduled + retention | a 10-minute test policy (keep last 2) runs twice; `forget` removes the third |
| Storage accuracy | OpsX number = `restic stats` = sum of S3 object sizes under the prefix |
| Integrity | `restic check --read-data` on the test repo |
| Download | pre-signed zip opens; checksums match |
| Retrieval without OpsX | the command runs on a second Linux box and on Windows (the owner's PC) |
| Break-glass | password from `escrow/` with the age private key, `restic restore` with the owner's own AWS access |
| Isolation | Cedar's session gets AccessDenied listing Aster's prefix |
| Interrupted | kill the agent mid-backup → "interrupted"; re-run resumes |
| Missing data | hot buckets and KV Store reported, job "completed with exclusions" |

Limits respected: Splunk keeps running, no data changed, nothing paid added beyond S3 use. Test repositories
under `repos/` are removed after the test only if the owner says so.

## Owner decisions (2026-12-08)

1. **Account:** the bucket is in the same AWS account as today's OpsX server and Cedar (the account all lab work
   now runs in). The roles go there.
2. **AWS setup:** I write the CloudFormation template (3 roles, bucket policy, `exports/` lifecycle) and show it;
   the owner reads it and runs it in CloudShell. Nothing is applied before that.
3. **Maintenance:** prune and checks run on the OpsX server; customer servers never get delete rights.
4. **Retire** the OpsX temporary store, upload port 5181, "keep on the server" and the unencrypted lab export once
   S3 backups work on Cedar.
5. **Open:** whether Cedar and Aster reach S3 through a NAT gateway or a public IP. Stage 6.2's storage check finds
   out read-only; if it is NAT, a free S3 gateway endpoint is proposed for approval.
