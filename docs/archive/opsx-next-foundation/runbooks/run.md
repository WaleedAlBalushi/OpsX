# Run OpsX Next (single host)

Requirements: Linux or WSL2, Docker with Compose, OpenSSL, Node 22 (for `opsxctl status` and tests).

```bash
cli/opsxctl init     # writes deploy/.env (mode 600) and prints the one-time setup token
cli/opsxctl start    # builds the image, starts db, temporal, migrate, api, worker; waits for the API
```

1. Open `http://127.0.0.1:5280` (through an SSH tunnel if the host is remote). Everything binds to 127.0.0.1.
2. **Setup:** enter the setup token, your organization, name, email and a password (12+ characters).
3. **MFA:** add the shown key to an authenticator app (manual entry, time-based) and enter its code.
4. Add customers and environments in **Customers & Integrations**; add people in **Administration**
   (they get a one-time password and no role until you grant one).
5. After setup, remove `OPSX_SETUP_TOKEN` from `deploy/.env` (it is ignored once a user exists).

| Task | Command |
|---|---|
| Status and OpsX health | `cli/opsxctl status` |
| Logs | `cli/opsxctl logs api` (or `db`, `temporal`, `migrate`, `worker`) |
| Backup | `cli/opsxctl backup` → `deploy/backups/` (OpsX + Temporal databases, mode 600) |
| Temporal UI (operators) | `docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile debug up -d temporal-ui` → `http://127.0.0.1:8233` |
| Stop | `cli/opsxctl stop` (volumes kept) |

**Keep `deploy/.env` safe and copied off the server.** It holds the database passwords and `OPSX_MASTER_KEYS`;
without the key, sealed secrets (MFA keys today, credentials later) can't be opened. Backups don't contain it.

## Ports

| Port (127.0.0.1) | Service |
|---|---|
| 5280 | Web app and API (`/api/v1`) |
| 5441 | PostgreSQL (admin access for operators only) |
| 8233 | Temporal UI (debug profile only) |

The smoke test uses its own project on 5290 / 5451 and removes itself.

## Rotating the master key

`OPSX_MASTER_KEYS` is a list `kid:base64key,…`; the first entry seals new values, all entries open old ones.
Prepend a new key (`openssl rand -base64 32`), restart the API, and keep the old entry until every value is
re-sealed (re-seal tooling is a Phase 8 item).
