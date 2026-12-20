---
name: opsx-install-cli
description: Use when working on installing or running OpsX — the opsxctl management CLI (init, start, stop, status, logs, doctor, backup), docker-compose, or the connection command that customers' servers run.
---

# OpsX installation and opsxctl

There is no separate installer: `cli/opsxctl init` writes `deploy/.env`, `cli/opsxctl start` builds, migrates and starts.
Read `cli/README.md` and `docs/deployment/README.md` first.

## opsxctl
- Bash, `set -Eeuo pipefail`, `shellcheck` clean, no dependency beyond Docker, openssl and curl.
- Running a command twice must be safe. `init` never overwrites an existing `deploy/.env`.
- `deploy/.env` has mode 600. Never print or log a secret. **Never regenerate `OPSX_MASTER_KEY`**: stored secrets couldn't be opened any more.
- Never write to the database directly, except the read-only checks of `doctor` and the dump of `backup`.
- Exit codes: 0 ok, 1 failed, 2 wrong use.
- A new command appears in its own help text, in `cli/README.md` and, if an operator needs it, in `docs/operations/`.

## docker-compose
- Ports bind to `OPSX_BIND` (localhost by default). Memory limits stay: they protect the server.
- A setting in `deploy/.env` reaches a process only if `docker-compose.yml` passes it. Document it in `docs/deployment/README.md`.

## Connection command (`deploy/connect`)
- What a server runs is signed: changing an agent or `connect.py` means new bundles and a new signed release. Read `docs/decisions/ADR-0024*` and `deploy/connect/README.md` first.
- Look before acting, so a second run repairs instead of duplicating. Test: `deploy/connect/test-reconnect.sh`.

## Tests
- `bash deploy/smoke-test.sh`: a throwaway installation from empty. Never test against a real project name or its volumes.
