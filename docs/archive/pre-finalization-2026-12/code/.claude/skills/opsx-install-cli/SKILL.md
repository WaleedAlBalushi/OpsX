---
name: opsx-install-cli
description: Use when working on the OpsX installer (install.sh — Database / Application / Single-node roles) or the opsxctl management CLI (start, stop, status, doctor, logs, backup, restore, connector, customer, user, upgrade, rollback, secrets rotate).
---

# OpsX installer and opsxctl

## install.sh
- `set -Eeuo pipefail`; preflight: Linux, root, Docker, Compose, OpenSSL, free ports, **clock sync**.
- Roles: 1) Database Server 2) Application Server 3) Single-Node / Lab.
- Show a summary (secrets shown as `<hidden>`) and ask to confirm before changing anything.
- Pull **versioned images**; never build from source on the target server.
- Generate secrets; write `.env` with `chmod 600`.
- Existing install directory → offer backup, choose another, or cancel.
- DB → App connection file is **one-time**: deleted after import, no DB admin password inside.
- Admin password shown once; forced change on first login. Do not store it in a file.
- Wait for readiness, then run `opsxctl doctor`.
- Non-interactive mode: `install.sh --config answers.env`; running twice must be safe.

## opsxctl
- Talks to the **OpsX API** with an admin token — never writes to the database directly.
- Secrets are prompted hidden and sent to the API; never printed or logged.
- `doctor` checks: containers, database, migration version, worker heartbeat, disk, TLS expiry, clock sync, every connector (Connection Doctor).
- `upgrade`: backup → migrate → health check → automatic rollback on failure.
- Clear exit codes (0 ok, 1 failed check, 2 usage error) so scripts can use it.

## Tests
- `shellcheck` clean.
- Run each role on a fresh VM in the AWS lab before release.
