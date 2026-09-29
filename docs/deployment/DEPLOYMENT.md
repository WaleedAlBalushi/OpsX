# OpsX Deployment and Environments

**Status:** Implemented backend MVP deployment  
**Last Updated:** 2026-09-29

## Deployment Model

OpsX is designed to be self-hosted by the organization using it.

One deployment represents one organization initially.

## Current Runtime Units

Docker Compose currently runs:

```text
postgres
migrate
api
worker
```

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

The production image does not run tests or `ts-node`.

## Docker Compose Services

### postgres

- image: `postgres:17-alpine`;
- database: `opsx`;
- user: `opsx`;
- host development port: `5433`;
- persistent named volume;
- healthcheck with `pg_isready`.

### migrate

Runs compiled migration code after PostgreSQL becomes healthy.

Expected steady state:

```text
Exited (0)
```

This is normal: the migration service is a one-shot task.

### api

Runs:

```text
node dist/main.js
```

Publishes:

```text
3000:3000
```

Nest listens on `0.0.0.0` so the service is reachable through Docker networking/port publishing.

### worker

Runs:

```text
node dist/worker/main.js
```

Default interval:

```text
60000 ms
```

The worker has no required public host port.

## Environment Variables

Root `.env` is used by Docker Compose for the PostgreSQL password.

Backend local development uses variables such as:

```text
DB_HOST
DB_PORT
DB_USER
DB_PASSWORD
DB_NAME
WORKER_INTERVAL_MS
```

Local `.env` files are ignored by Git.

Never commit real passwords or production connector credentials.

## Fresh Local Backend Startup

From repository root:

```bash
# create a local .env containing POSTGRES_PASSWORD

docker compose up -d --build postgres migrate api worker
```

Check:

```bash
docker compose ps -a
```

Expected shape:

```text
postgres   Up (healthy)
migrate    Exited (0)
api        Up
worker     Up
```

Health check:

```bash
curl http://localhost:3000/health
```

Expected:

```json
{"service":"opsx-api","status":"ok"}
```

## Demo Seed Data

The current backend includes explicit SQL seed files.

Recommended demo seed order:

```text
mock-integration.sql
mock-source.sql
source-freshness.sql
assurance-test-scenarios.sql
operational-event-rules.sql
ingestion-usage.sql
component-health.sql
dependency-impact.sql
troubleshooting.sql
```

The first file is important on a fresh database because later resource mappings and observations expect the `Mock Integration` record to exist.

Example loader from repository root:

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
  troubleshooting.sql
do
  docker compose exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U opsx -d opsx \
    < backend/seeds/$f
done
```

Restarting the worker runs an immediate assurance cycle:

```bash
docker compose restart worker
```

## Local Development Outside Docker

Backend can also run locally against PostgreSQL on host port 5433.

Common commands:

```bash
cd backend
npm run migrate
npm run start:api
npm run start:worker
npm test
npm run build
```

Do not run a local API on port 3000 at the same time as the Docker API.

## Persistence

PostgreSQL data is stored in a named Docker volume.

`docker compose down` does not remove the volume by default.

Removing the volume creates a fresh empty database and requires migrations + seeds again.

## Production Handover Requirements

Before production use, an operator still needs to define:

- approved secret management;
- backups/recovery;
- database retention;
- TLS/reverse proxy;
- authentication/authorization;
- organization network routing/allowlists;
- real connector credentials;
- logging/monitoring policy;
- upgrade/migration procedure.

## Out of Scope for Current MVP

- Kubernetes-specific deployment;
- hosted multi-tenant SaaS;
- mandatory cloud-managed dependencies;
- external centralized OpsX control plane.
