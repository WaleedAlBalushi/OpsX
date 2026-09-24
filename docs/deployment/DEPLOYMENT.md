# OpsX Deployment and Environments

**Status:** Deployment-neutral production plan with Docker Compose as the working local/demo/handover target. Actual Beyon hosting platform is TBD.

## 1. Runtime Units

Current working runtime shape:

```text
Web Frontend
Backend API
Worker / Scheduler
PostgreSQL
```

API and worker come from the same backend codebase/application but run as separate processes.

For local development, demo and internship handover, the target is to run these units through Docker Compose.

Conceptually:

```text
docker compose up
    -> frontend
    -> api
    -> worker
    -> postgres
```

API and worker should normally use the same backend image with different runtime commands.

---

## 2. Environments

Expected lifecycle:

### Local Development

- Docker Compose where practical once the real application foundation exists,
- mock/synthetic data,
- local/dev PostgreSQL,
- no production credentials required.

### Shared Development / Test

- team-accessible deployment if Beyon provides one,
- mock/sanitized/test integrations,
- integration and end-to-end testing.

### Pilot

- approved environment,
- approved read-only integrations,
- controlled real/test customer data.

Exact production environment names/infrastructure are TBD.

---

## 3. Containerization

Docker containerization is the working delivery target for the application.

The repository should evolve toward a layout that supports:

```text
frontend/
backend/
docker-compose.yml
.env.example
```

with Dockerfiles for the application runtime units.

The intended local/demo experience is eventually close to:

```bash
git clone <repo>
cd OpsX
cp .env.example .env
docker compose up -d
```

The exact production container runtime remains a Beyon decision.

Do not introduce Kubernetes-specific architecture unless Beyon uses/requires it or scale demonstrates a real need.

---

## 4. Configuration

Use environment/runtime configuration for:

- database connection,
- integration endpoints,
- credentials/secret references,
- collection settings,
- authentication configuration,
- environment flags.

Do not commit secrets.

Provide `.env.example` with non-secret documented configuration keys when implementation begins.

---

## 5. Database

PostgreSQL is the working database choice.

For local Docker Compose development, PostgreSQL may run as a container with a persistent development volume.

Pilot/production deployment must define:

- managed vs self-hosted PostgreSQL,
- backup/recovery,
- migrations,
- retention,
- connectivity,
- encryption requirements.

These remain TBD with Beyon.

---

## 6. Network Access

Pilot deployment must have approved connectivity to required systems.

TBD:

- private network/VPN/VPC requirements,
- allowlists,
- proxy,
- DNS,
- certificate requirements.

Connector configuration must not assume all external systems are internet-accessible REST APIs.

---

## 7. CI/CD

Exact platform is TBD.

Once implementation begins, the pipeline should at minimum support:

- dependency install,
- formatting/linting,
- type checking,
- unit tests,
- integration tests where possible,
- application/container build,
- security/dependency checks,
- controlled deployment.

---

## 8. Migration Strategy

Database schema changes must be versioned through the selected backend ecosystem's migration tooling.

Never rely on manual production schema edits as the normal deployment process.

Container startup must not hide uncontrolled schema changes; migrations should be explicit and repeatable.

---

## 9. Handover Goal

A key delivery goal is that another engineer can start the approved local/demo OpsX stack using documented Docker commands without manually installing each runtime service.

The final deployment documentation should explain:

- prerequisites,
- environment configuration,
- build/start/stop commands,
- migrations,
- seed/mock data,
- health checks,
- logs,
- backup/restore assumptions where applicable,
- known production differences.

---

## 10. Open Deployment Questions

See `../project/OPEN_QUESTIONS.md` for:

- production hosting platform,
- approved production container runtime,
- CI/CD standards,
- network path,
- secret-management platform,
- database service,
- environment availability.
