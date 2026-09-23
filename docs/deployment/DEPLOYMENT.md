# OpsX Deployment and Environments

**Status:** Deployment-neutral plan. Actual Beyon hosting platform is TBD.

## 1. Runtime Units

Current working runtime shape:

```text
Web Frontend
Backend API
Worker / Scheduler
PostgreSQL
```

API and worker come from the same backend codebase/application but run as separate processes.

---

## 2. Environments

Expected lifecycle:

### Local Development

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

Exact environment names/infrastructure are TBD.

---

## 3. Containerization

Containerization is a likely deployment-neutral option, but it is not yet a Beyon-approved requirement.

Do not design Kubernetes-specific architecture unless Beyon uses/requires it.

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

---

## 5. Database

PostgreSQL is the working database choice.

Deployment must define:

- managed vs self-hosted PostgreSQL,
- backup/recovery,
- migrations,
- retention,
- connectivity,
- encryption requirements.

These are TBD with Beyon.

---

## 6. Network Access

Pilot deployment must have approved connectivity to required systems.

TBD:

- private network/VPN/VPC requirements,
- allowlists,
- proxy,
- DNS,
- certificate requirements.

---

## 7. CI/CD

Exact platform is TBD.

Once implementation begins, the pipeline should at minimum support:

- dependency install,
- formatting/linting,
- type checking,
- unit tests,
- integration tests where possible,
- build,
- security/dependency checks,
- controlled deployment.

---

## 8. Migration Strategy

Database schema changes must be versioned through the selected backend ecosystem's migration tooling.

Never rely on manual production schema edits as the normal deployment process.

---

## 9. Open Deployment Questions

See `../project/OPEN_QUESTIONS.md` for:

- hosting platform,
- container runtime,
- CI/CD standards,
- network path,
- secret-management platform,
- database service,
- environment availability.
