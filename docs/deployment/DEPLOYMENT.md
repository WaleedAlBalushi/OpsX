# OpsX Deployment and Environments

**Status:** Working self-hosted deployment plan  
**Last Updated:** 2026-09-27

## Deployment Model

OpsX is designed to be self-hosted by the organization using it.

```text
GitHub repository
    -> clone
    -> configure local integrations/rules
    -> docker compose up
    -> organization runs its own OpsX instance
```

One deployment represents one organization initially.

## Runtime Units

```text
frontend
api
worker
postgres
```

API and worker come from the same backend codebase/image but run with different commands.

## Local / Demo Target

Docker Compose is the standard local/demo/handover target.

Target experience:

```bash
cp .env.example .env
docker compose up -d
```

Exact commands will be finalized when application code exists.

## Environments

### Local Development

- Docker Compose where practical;
- synthetic/mock data;
- local PostgreSQL;
- no production credentials required.

### Shared Test / Pilot

- organization-controlled environment;
- sanitized/test or approved real integrations;
- read-only connector access.

### Production / Internal Deployment

- chosen by the organization operating OpsX;
- same application containers may be deployed using that organization's approved runtime and secret-management standards.

## Configuration

Use runtime configuration for:

- database connection;
- connector endpoints;
- credential/secret references;
- collection settings;
- authentication/SSO;
- organization-specific rules/thresholds;
- environment flags.

Never commit secrets. Provide `.env.example` with placeholders only.

## Database

PostgreSQL is the working database.

Production operators must define:

- backup/recovery;
- migrations;
- retention;
- connectivity;
- encryption;
- managed vs self-hosted database choice.

The repository must not assume one cloud provider.

## Network Access

Each installation must have approved connectivity to the systems configured through OpsX connectors.

Potential requirements include VPN/VPC routing, allowlists, proxies, DNS and certificates.

## CI/CD

Once implementation begins, CI should cover at minimum:

- dependency install;
- formatting/linting;
- type checking;
- unit tests;
- connector/integration tests where possible;
- application/container build;
- dependency/security checks.

## Database Migrations

Schema changes must be versioned and repeatable through the selected backend migration tooling.

Do not rely on manual production schema edits.

## Handover Goal

Another engineer should eventually be able to clone the repository, configure environment variables, start the Docker stack, load mock/sample data and understand how to add a connector without manually installing every runtime service.

## Out of Scope for Initial Delivery

- Kubernetes-specific architecture;
- hosted multi-tenant SaaS;
- mandatory cloud-managed services;
- external centralized OpsX control plane.
