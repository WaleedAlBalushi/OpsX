# OpsX Development and Lab Deployment

**Updated 2026-10-14.** This is a **local/self-hosted development deployment**, not a hardened production recipe. The React frontend and BOTSv3 lab are separate from core Compose.

## Prerequisites

Docker Engine/Compose, Node 22/npm, Python 3 for optional lab utilities, tmux for lab session manager, local `~/OpsX` checkout and approved configuration secrets. Keep `.env` excluded from Git. Ensure existing containers/images/data volume are backed up before destructive operations.

## Compose services (verified from `docker-compose.yml`)

| Service | Runtime | Ports / lifecycle |
|---|---|---|
| `postgres` | PostgreSQL 17 Alpine | host `5433` -> container `5432`, named persistent volume `opsx_postgres_data`, healthcheck |
| `migrate` | backend compiled migration runner | one-shot after DB healthy; normally exits 0 |
| `api` | `node dist/main.js` | `3000:3000` |
| `worker` | `node dist/worker/main.js` | no host port; interval default 60,000ms |

Both API and worker are created from the backend Docker build context and have DB connection variables. The only core compose port for API is 3000, with Postgres development port 5433. **Not appropriate exposure for production without proper network restrictions**.

## Environment variables

Root `.env`: `POSTGRES_PASSWORD` for Compose. Backend DB variables: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`; worker optionally `WORKER_INTERVAL_MS`. Splunk connector credentials/config are separately configured at runtime in integration records/environment as appropriate. No credentials in docs, CLI history or public repo.

## Initial startup

```bash
cd ~/OpsX
# Provide valid local secret configuration first
docker compose up -d --build postgres migrate api worker
docker compose ps -a
curl -fsS http://localhost:3000/health
```

Optional local manager (repo script):

```bash
./opsx.sh start
./opsx.sh status
./opsx.sh logs
./opsx.sh stop
```

The manager also operates the Vite development UI (inspect its behavior if processes were started manually). Avoid two Vite processes or APIs competing for same port.

## Frontend development

```bash
cd ~/OpsX/frontend
npm ci
npm run dev
# other terminal or later:
npm run build
```

Vite address defaults `http://localhost:5173`, strict port. It proxies `/api` to `127.0.0.1:3000`; API endpoints themselves have no `/api` prefix. React Router deep links must be served by frontend fallback in eventual production deployment.

## Backend build and tests

```bash
cd ~/OpsX/backend
npm ci
npm run build
npm test
```

Test suites requiring PostgreSQL need a usable configured test DB; **do not point destructive tests at a valued production/persistent lab DB**. The one-shot migrations run as Compose `migrate`. Check failures via `docker compose logs --tail=150 migrate`.

## Rebuild after source changes

```bash
cd ~/OpsX
# API controller changes
docker compose up -d --build --no-deps api
# Worker/evaluator/connector changes
docker compose up -d --build --no-deps worker
# Verify health after startup, not immediately after image rebuild:
for n in $(seq 1 30); do
  curl -fsS http://localhost:3000/health >/dev/null 2>&1 && break
  sleep 2
done
```

Use `--no-deps` only when schema and dependency services are already correct; it will not run a pending migration automatically. For schema changes, use the normal migration lifecycle first. Avoid `docker compose down -v`: this deletes persistent database volume.

## Separate Splunk BOTSv3 lab

The repository includes scripts under `scripts/lab` but depends on a prepared separate `~/splunk-lab` directory and Splunk Enterprise instance. Start/check via `bash scripts/lab/opsx-lab.sh status|start|stop|attach`, as described in `../lab/BOTSV3_SIMULATION.md`. No claim that core Compose alone starts replay/queue assurance.

## Observability and recovery

```bash
cd ~/OpsX
docker compose ps -a
docker compose logs --tail=100 api
docker compose logs --tail=100 worker
docker compose logs --tail=100 migrate
curl -i http://localhost:3000/health
curl -i http://localhost:3000/overview
```

A 200 `/health` validates process health only; data correctness needs endpoint and sample checks. `curl: (56) connection reset` immediately after rebuild can occur during startup; wait and inspect logs instead of assuming an application bug. A Python JSON decode failure following curl is secondary if no response was produced.

## Production requirements outstanding

Organization-approved auth/SSO/RBAC and tenant/customer scoping; HTTPS/reverse proxy; secret manager and TLS verification; private database networking; backups/restore tested; migrations/rollback strategy; signed/pinned images and dependency scanning; CI/CD; monitoring/alerts; retention/masking; API request limits; frontend static hosting/SPA fallback; restricted connector privileges; audited user actions. See `../security/SECURITY_STATUS.md`.