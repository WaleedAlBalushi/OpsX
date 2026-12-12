# Getting data back without OpsX

For the day OpsX, its database and its servers are gone. You need three things: **read access to the bucket**, **a recovery private key**, and a Linux computer with `aws`, `age` and `restic`.

<!-- diagram: recovery/independent-recovery -->
```mermaid
%% Purpose: reading a backup with AWS and a recovery key only: no OpsX, no database, no server of ours.
sequenceDiagram
  autonumber
  actor P as Person with a recovery key
  participant C as Any Linux computer or CloudShell
  participant S as S3 bucket
  P->>C: AWS sign-in that may read the bucket
  C->>S: list escrow/ and repos/
  C->>S: get escrow/…/application.age
  P->>C: age private key (offline copy)
  C->>C: age --decrypt: the repository's password
  C->>S: restic snapshots
  S-->>C: what exists, when, from which host
  C->>S: restic restore snapshot into an empty folder
  S-->>C: files, restic checks every hash
  P->>C: follow APPLICATION.md and SERVER.md in the backup
```

<sub>Source: [independent-recovery.mmd](../diagrams/recovery/independent-recovery.mmd) · [SVG](../diagrams/recovery/independent-recovery.svg)</sub>
<!-- /diagram -->

> Try this once a quarter with a small application. A recovery key nobody has tried is a hope, not a key.

## 1. Prepare

```bash
mkdir restore && cd restore
aws sts get-caller-identity                          # the account that holds the bucket
aws s3 ls s3://<bucket>/escrow/ --recursive          # escrow/<customer>/<server>/<application>.age
```

Folder names are ids. To translate them, open OpsX's own backup first (step 4) and read `ENVIRONMENT.md`.

## 2. Open one repository

```bash
aws s3 cp s3://<bucket>/escrow/<customer>/<server>/<application>.age .
age -d -i recovery.key <application>.age             # prints the repository's password
export RESTIC_REPOSITORY=s3:s3.<region>.amazonaws.com/<bucket>/repos/<customer>/<server>/<application>
export RESTIC_PASSWORD='<password>'
restic snapshots                                     # one snapshot per part; tag opsx-job=<backup>
```

## 3. Restore

```bash
restic ls latest                                     # look first
restic restore latest --target ./out --verify        # into an empty folder, never over a live system
```

| Part | Bring it back with |
|---|---|
| `*.dump` (PostgreSQL) | `pg_restore --clean --if-exists -d <database> file.dump` |
| `globals….sql` (PostgreSQL roles) | `psql -f globals.sql`, before the databases |
| `….sql` (MySQL, MariaDB) | `mysql < file.sql` |
| Splunk folders | Stop Splunk of the same version, put the folders back with their owner, start |
| Compose project | Restore files and volumes, `docker compose up -d` |

Then follow `APPLICATION.md`, and compare the server with `SERVER.md`. What was left out (keys, certificates, licences) is listed there.

Keep the password out of your shell history: a leading space before `export` does that in most shells, or use `RESTIC_PASSWORD_FILE`.

## 4. Rebuild OpsX itself

<!-- diagram: recovery/rebuild-opsx -->
```mermaid
%% Purpose: rebuilding OpsX itself from the bucket when its server is gone.
flowchart TB
  a["Bucket + a recovery private key"]
  b["escrow: opsx-self.age and<br/>opsx-master-key.age"]
  c["restic restore opsx-self:<br/>database dump, ENVIRONMENT.md"]
  d["New server: clone the repository<br/>at the release tag"]
  e["deploy/.env with the recovered<br/>master key"]
  f["pg_restore into an empty database"]
  g["opsxctl start: migrations, health"]
  h["Connections: stored credentials open again;<br/>a new instance role must be trusted"]
  a --> b --> c --> f
  b --> e
  d --> e --> f --> g --> h
```

<sub>Source: [rebuild-opsx.mmd](../diagrams/recovery/rebuild-opsx.mmd) · [SVG](../diagrams/recovery/rebuild-opsx.svg)</sub>
<!-- /diagram -->

The exact commands are in [the runbook](../operations/recovery.md#rebuild-opsx-on-a-new-server-opsx-gone). The master key comes first: without it the restored database can't open its stored credentials.

## 5. If something doesn't work

| Problem | Try |
|---|---|
| `age: no identity matched` | This key wasn't active when the password was escrowed. Use the other recovery key |
| `AccessDenied` | Your AWS sign-in needs `s3:GetObject` and `s3:ListBucket` on the bucket |
| `repository is already locked` | Nothing is running any more: `restic unlock` |
| Data missing from the newest snapshot | `restic snapshots`, then an older id |
| An object was overwritten or deleted | Versioning keeps it 30 days: `aws s3api list-object-versions` |
| `ciphertext verification failed` | The object is damaged. Get its earlier version, then `restic check` |

## 6. Keep safe, apart from OpsX

1. The recovery private keys, in two places, held by two people.
2. The name and Region of the bucket.
3. An AWS sign-in that can read it.
4. This page, printed or stored elsewhere.
