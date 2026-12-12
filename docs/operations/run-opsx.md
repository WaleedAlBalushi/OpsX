# Run OpsX (single node / lab)

Requirements: Linux (or WSL2), Docker with Compose, OpenSSL, curl.

```bash
cli/opsxctl init        # creates deploy/.env (mode 600) 
cli/opsxctl start       # builds and starts db, migrate, api, worker, workflow-runner, web; waits until healthy
cli/opsxctl url         # prints the address (default http://127.0.0.1:5180)
```

Open the address and create the first admin: full name, username, password. Through localhost or a tunnel nothing else
is needed; from another address, open the link that `cli/opsxctl setup-link` prints. Setup closes for good once the admin
exists, so do this right after the first start.

Upgrading from email sign-in: each user's username is the part of their email before the `@` (shown in Users & roles).
Their email also still works in the username field. MFA codes are no longer asked (ADR-0017).

## Day to day
| Task | Command |
|---|---|
| Health check | `cli/opsxctl doctor` |
| Logs | `cli/opsxctl logs api` (db, migrate, api, worker, workflow-runner, web) |
| AWS read-only check | `cli/opsxctl aws-check eu-north-1 <account-id>` |
| Stop / start | `cli/opsxctl stop` / `cli/opsxctl start` |
| Backup | `cli/opsxctl backup` → `deploy/backups/` |
| End-to-end test | `deploy/smoke-test.sh` (throwaway stack, removed afterwards) |

## Keep safe
- `deploy/.env` holds the database password, the **master key** and the setup token. Without the master key,
  stored connection secrets cannot be decrypted — store it outside the server as well.
- Backups contain encrypted secrets; keep them with the same care.

## Ports (defaults, bound to 127.0.0.1)
Web 5180 · Database 5440. Change `OPSX_BIND`, `OPSX_WEB_PORT`, `OPSX_DB_PORT` in `deploy/.env`.
