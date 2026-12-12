# Deployment

From an empty server to a running OpsX, and everything after that.

## 1. What you need

| | Minimum | Comfortable |
|---|---|---|
| System | Linux x86-64 or arm64, or WSL 2 | Ubuntu 22.04 or later |
| Memory | 2 GB plus swap (see [small server](../operations/small-server.md)) | 4 GB |
| CPU, disk | 2 cores, 20 GB | 4 cores, 50 GB SSD |
| Software | Docker with Compose 2, git, openssl, curl | the same |
| Outgoing | Docker Hub, npm, GitHub while building; then your Splunk (8089), servers (22), AWS (443), mail | |

Clock synchronisation matters: freshness is judged by time. `opsxctl doctor` checks it.

## 2. Install

<!-- diagram: deployment/install -->
```mermaid
%% Purpose: from an empty server to the first verdict.
flowchart TB
  a["Linux server: Docker with Compose,<br/>git, openssl, curl"]
  b["git clone, check out the release tag"]
  c["cli/opsxctl init<br/>deploy/.env with new secrets, mode 600"]
  d["Copy the master key to a safe place"]
  e["cli/opsxctl start<br/>build, migrate, start, wait until healthy"]
  f["Open through a tunnel,<br/>create the first admin"]
  g["Add connection: one command"]
  h["Discovery proposes; approve the baselines"]
  i(["First verdicts within 5 minutes"])
  a --> b --> c --> d --> e --> f --> g --> h --> i
```

<sub>Source: [install.mmd](../diagrams/deployment/install.mmd) · [SVG](../diagrams/deployment/install.svg)</sub>
<!-- /diagram -->

```bash
git clone https://github.com/WaleedAlBalushi/OpsX.git && cd OpsX
git checkout v3.0.0           # a release tag; main is the latest verified state
cli/opsxctl init              # writes deploy/.env (mode 600) with new secrets
cli/opsxctl start             # builds, migrates, starts, waits until healthy
cli/opsxctl doctor
cli/opsxctl url
```

**Now copy `OPSX_MASTER_KEY` from `deploy/.env` to a safe place.** Without it, stored credentials can't be opened again.

Open the address on the server itself or through a tunnel:

```bash
ssh -L 5180:127.0.0.1:5180 you@server       # then http://localhost:5180
```

Create the first admin there. From another address, `cli/opsxctl setup-link` prints a one-time link.

## 3. Settings

All in `deploy/.env`:

| Variable | Default | Meaning |
|---|---|---|
| `OPSX_MASTER_KEY` | generated | 32 bytes, base64. Seals every secret. **Never change it** |
| `POSTGRES_PASSWORD` | generated | Database password |
| `OPSX_SETUP_TOKEN` | generated | Only for creating the first admin from another address |
| `OPSX_BIND` | `127.0.0.1` | Address the web and database ports listen on |
| `OPSX_WEB_PORT`, `OPSX_DB_PORT` | 5180, 5440 | Ports on the host |
| `OPSX_COOKIE_SECURE` | `false` | `true` behind TLS |
| `OPSX_VERSION` | `3.0.0` | Image tag, and the version shown |
| `OPSX_AWS_CONCURRENCY` | 3 | AWS reads at once |
| `OPSX_SESSION_HOURS` | 8 | How long a sign-in lasts |
| `OPSX_WORKER_INTERVAL_MS` | 30000 | Pause between the worker's rounds |
| `OPSX_BACKUP_CONCURRENCY` | 3 | Backups at once (1 per server always) |
| `OPSX_DISCOVERY_HOURS` | 24 | Hours between server discoveries |
| `OPSX_HOST_INSTANCE`, `OPSX_HOST_REGION` | found | The EC2 instance OpsX runs on |

`OPSX_S3_ENDPOINT`, `OPSX_STS_ENDPOINT` and `OPSX_RESTIC` exist for tests only.

## 4. Daily commands

| Task | Command |
|---|---|
| Health | `cli/opsxctl doctor` |
| State | `cli/opsxctl status` |
| Logs | `cli/opsxctl logs api` (or `worker`, `operator`, `aws-collector`, `workflow-runner`, `web`, `db`, `migrate`) |
| Stop, start again | `cli/opsxctl stop`, `cli/opsxctl start` |
| Back up the database | `cli/opsxctl backup` |
| Test AWS access | `cli/opsxctl aws-check eu-north-1` |
| Check the activity log | `cli/opsxctl activity-verify` |

## 5. Update and roll back

<!-- diagram: deployment/update-rollback -->
```mermaid
%% Purpose: updating without losing anything, and going back.
flowchart TB
  b["cli/opsxctl backup"]
  p["git fetch, check out<br/>the new tag"]
  s["cli/opsxctl start<br/>both images built before anything stops"]
  m{"migrate ok?"}
  h{"doctor healthy?"}
  ok(["Done"])
  r["Check out the previous tag,<br/>cli/opsxctl start"]
  db["Only if data is damaged:<br/>pg_restore the dump"]
  b --> p --> s --> m
  m -->|"yes"| h
  m -->|"no: rolled back by itself"| r
  h -->|"yes"| ok
  h -->|"no"| r
  r -.-> db
```

<sub>Source: [update-rollback.mmd](../diagrams/deployment/update-rollback.mmd) · [SVG](../diagrams/deployment/update-rollback.svg)</sub>
<!-- /diagram -->

```bash
cli/opsxctl backup
git fetch --tags && git checkout <new tag>
cli/opsxctl start && cli/opsxctl doctor
```

What runs keeps running until both images are built. Going back is the same with the older tag: migrations only add, so older code works on the newer schema. Restore the dump only if data is damaged.

After an update, run the connection command once on each connected account or server when a page says an agent is out of date.

## 6. Connect something

Click **Add connection**, copy the command, run it in AWS CloudShell or on the server. Full guide: [connect an environment](../operations/connect-environment.md).

## 7. In production

OpsX has been run in a lab, not in production. Before real customers:

1. TLS in front (nginx, Caddy or a load balancer) and `OPSX_COOKIE_SECURE=true`; still not on the public internet.
2. A private network or VPN: there is no second factor.
3. The master key and a recovery key outside the server, with two people.
4. `cli/opsxctl backup` from cron, copied elsewhere, and a restore tried once.
5. Docker log rotation and a disk alarm.
6. Only a few people with access to the server: Docker rights are full rights.
7. A security test by someone else.

## 8. Remove

```bash
cli/opsxctl stop                                   # keeps all data
```

`docker compose … down -v` deletes the database. There is no way back without a backup. Agents on servers have their own `--uninstall`; `connect.py --remove` undoes the AWS roles. The bucket and its backups always stay.

## 9. Something is wrong

| You see | Look at |
|---|---|
| `migrate` failed | `cli/opsxctl logs migrate`. The failed file was rolled back; go back to the last tag |
| `OPSX_MASTER_KEY must be 32 bytes` | `deploy/.env` was changed. Put the right key back |
| API `degraded` | The worker isn't beating: `cli/opsxctl logs worker` |
| 502 in the browser | The api container restarts: `cli/opsxctl logs api` |
| Building is very slow | Too little memory: [small server](../operations/small-server.md) |
| "Secrets would be replaced" from `init` | `deploy/.env` exists. That is right: don't use `--force` on an installation with data |

More: [troubleshooting by area](../operations/README.md#when-something-is-wrong).
