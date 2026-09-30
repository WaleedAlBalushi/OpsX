# OpsX Deployment and Environments

**Status:** Working self-hosted MVP/demo runtime  
**Last Updated:** 2026-09-30

## Deployment Model

OpsX is designed to be self-hosted by the organization using it.

One deployment represents one organization initially.

## Current Runtime Units

Docker Compose runs:

```text
postgres
migrate
api
worker
```

The React/Vite frontend currently runs separately through the local development/demo workflow.

The API and worker are built from the same backend image and started with different commands.

## Backend Image

`backend/Dockerfile` uses a multi-stage Node 22 Alpine build.

Build stage:

```text
npm ci
TypeScript compile
```

Runtime stage:

```text
npm ci --omit=dev
copy dist
copy migrations
run compiled Node entry point
```

## Docker Compose Services

### postgres

- image: `postgres:17-alpine`;
- database: `opsx`;
- user: `opsx`;
- host development port: `5433`;
- persistent named volume;
- `pg_isready` health check.

### migrate

Runs compiled migrations after PostgreSQL becomes healthy.

Expected steady state:

```text
Exited (0)
```

### api

Runs:

```text
node dist/main.js
```

Publishes:

```text
3000:3000
```

### worker

Runs:

```text
node dist/worker/main.js
```

Default interval:

```text
60000 ms
```

The worker starts a collection/assurance cycle when it starts and then repeats on the configured interval.

## Frontend Runtime

Current demo frontend:

```bash
cd frontend
npm run dev
```

Default Vite URL:

```text
http://localhost:5173
```

Production frontend packaging/reverse-proxy deployment is still a later hardening task.

## OpsX Manager Script

The recommended local/demo management entry point is now:

```bash
./opsx.sh
```

Interactive menu actions:

```text
1 Start OpsX
2 Restart OpsX
3 Stop OpsX
4 Status / Health
5 View Logs
6 Build & Test
7 Rebuild Everything
8 Open Dashboard
```

Direct command mode:

```bash
./opsx.sh start
./opsx.sh restart
./opsx.sh stop
./opsx.sh status
./opsx.sh logs
./opsx.sh test
./opsx.sh rebuild
./opsx.sh open
```

The script:

- checks Docker, Compose, Node, npm and curl;
- starts/stops Docker backend services;
- starts the Vite frontend in the background;
- records frontend PID/logs in a runtime directory;
- checks PostgreSQL, API and frontend health;
- exposes service logs;
- runs frontend/backend builds and backend tests;
- can rebuild Docker images;
- preserves the PostgreSQL volume during normal stop/restart.

Optional shell convenience:

```bash
sudo ln -sf /path/to/OpsX/opsx.sh /usr/local/bin/opsx
```

Then:

```bash
opsx start
opsx status
opsx stop
```

## Environment Variables

Root `.env` is used by Docker Compose for the PostgreSQL password.

Backend variables include:

```text
DB_HOST
DB_PORT
DB_USER
DB_PASSWORD
DB_NAME
WORKER_INTERVAL_MS
```

Never commit real production passwords or connector credentials.

## Fresh Startup

From repository root, preferred demo method:

```bash
./opsx.sh start
```

Manual backend equivalent:

```bash
docker compose up -d --build postgres migrate api worker
```

Check:

```bash
docker compose ps -a
curl http://localhost:3000/health
```

## Demo Seed Data

Recommended seed order now includes the processing-stage seed:

```text
mock-integration.sql
mock-source.sql
source-freshness.sql
assurance-test-scenarios.sql
operational-event-rules.sql
ingestion-usage.sql
component-health.sql
dependency-impact.sql
processing-stage.sql
troubleshooting.sql
```

Example loader:

```bash
for f in \
  mock-integration.sql \
  mock-source.sql \
  source-freshness.sql \
  assurance-test-scenarios.sql \
  operational-event-rules.sql \
  ingestion-usage.sql \
  component-health.sql \
  dependency-impact.sql \
  processing-stage.sql \
  troubleshooting.sql
do
  docker compose exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U opsx -d opsx \
    < backend/seeds/$f
done
```

Restart the worker to run an immediate fresh cycle:

```bash
docker compose restart worker
```

## Local Development Outside Docker

Backend commands:

```bash
cd backend
npm run migrate
npm run start:api
npm run start:worker
npm test
npm run build
```

Frontend commands:

```bash
cd frontend
npm run dev
npm run build
```

Do not run two APIs on port 3000 or two Vite instances on the same port.

## Persistence

PostgreSQL data is stored in a named Docker volume.

```text
docker compose down
```

does not remove the volume by default.

Avoid `docker compose down -v` unless intentionally resetting the database.

## Production Handover Requirements

Before production use define:

- approved secret management;
- backup/recovery;
- retention;
- TLS/reverse proxy;
- production frontend serving;
- authentication/authorization;
- network routing/allowlists;
- real connector credentials;
- logging/monitoring policy;
- upgrade/migration procedure;
- Change Approval persistence/audit controls if that extension is approved.

## Out of Scope for Current MVP

- Kubernetes-specific deployment;
- hosted multi-tenant SaaS;
- mandatory cloud-managed dependencies;
- external centralized OpsX control plane.
