# OpsX Security

**Status:** Backend MVP security boundary documented  
**Last Updated:** 2026-09-29

## Current Security Boundary

OpsX backend MVP is designed as a self-hosted, read-only operational-assurance system.

Current principles:

- external integrations should use least privilege;
- real production connectors should be read-only by default;
- no autonomous remediation or command execution;
- no credentials or secrets in Git;
- no provider credentials returned by the API;
- one deployment represents one organization initially;
- hosted multi-tenant SaaS isolation is out of scope.

## Secrets

Root and backend `.env` files are ignored by Git.

The repository contains `.env.example` placeholders only.

Current Docker Compose requires a locally supplied PostgreSQL password through runtime environment configuration.

Never commit:

- database passwords;
- API keys/tokens;
- client secrets;
- private keys;
- real certificates;
- production connector credentials.

## API Exposure

Current local backend exposes:

```text
API: localhost:3000
PostgreSQL development port: localhost:5433
```

For production/internal deployment, PostgreSQL should not be exposed unnecessarily and the API should sit behind the organization's approved TLS/reverse-proxy/network controls.

## Validation Implemented

Current API hardening includes:

- UUID validation on impact lookups;
- explicit not-found handling for unknown impact components;
- explicit not-found handling for unknown troubleshooting guides;
- canonical response shaping rather than raw provider payload exposure.

## Authentication and Authorization

Authentication/SSO/RBAC are **not implemented in the backend MVP**.

Before real user/pilot deployment, add organization-approved authentication and authorization without hard-coding one company's identity system into the generic core.

## Connector Safety

Real connectors should document minimum read-only permissions.

Core semantic safety rules:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
```

This reduces the risk of a connector failure creating a false managed-service conclusion.

## Troubleshooting Safety

Troubleshooting guides are read-only information.

OpsX does not execute commands, scripts or remediation actions in the MVP.

## Data Handling

Current demo data is synthetic.

Before real connectors, each deployment must define:

- permitted fields;
- retention;
- redaction/masking;
- raw event/payload handling;
- export restrictions;
- backup protection;
- audit requirements.

## Container / Supply-Chain Notes

Current backend image:

- uses Node 22 Alpine;
- uses `npm ci` with lockfile;
- uses a multi-stage build;
- installs production dependencies only in the runtime stage;
- excludes local `.env`, logs and build artifacts from Docker context.

Recommended pilot hardening:

- dependency/security scanning;
- container image scanning;
- pin/review base image updates;
- non-root runtime user if required by deployment standard;
- TLS/reverse proxy;
- approved secret manager;
- regular PostgreSQL backups;
- authentication/authorization testing;
- connector permission review;
- log/secret leakage review.

## Historical Note

A development `.env` was accidentally committed earlier in project history and the credential was rotated. Current Git tracking ignores `.env` files. Before public release, repository-history cleanup should be considered even though the exposed credential is no longer active.
