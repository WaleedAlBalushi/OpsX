# OpsX Security

**Status:** Working security principles  
**Last Updated:** 2026-09-27

## Security Goals

OpsX must:

- use least-privilege external-system access;
- keep initial production connectors read-only;
- protect secrets;
- preserve customer/environment separation inside an installation;
- avoid false Healthy conclusions when data is unavailable;
- support organization-selected authentication/authorization;
- remain safe for self-hosted deployment.

## External-System Access

Initial real connectors are read-only. Request only the permissions/data required for assurance.

Write/remediation actions require a separate future security/design decision.

## Authentication

Authentication is deployment-specific.

The generic project must not hard-code one company's SSO. It should allow an organization to configure an approved identity provider later.

## Authorization

Primary user is SOC / Security Engineering.

One OpsX deployment represents one organization initially. Within it, customer/environment access restrictions may be added when required.

Hosted multi-tenant SaaS isolation is not part of the initial architecture.

## Secrets

Never commit passwords, API keys, access tokens, private keys, client secrets or real certificates.

Use environment/runtime secret references. `.env.example` contains placeholders only.

## Sensitive Data

Mock/sample data must be synthetic.

Before real connectors, each deployment must define:

- permitted fields;
- masking/redaction;
- storage/retention;
- export restrictions;
- raw operational-error payload handling.

## Logging

Application logs must not expose credentials, auth headers, secrets or unnecessarily sensitive provider/customer payloads.

## Integration Failure Safety

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
```

## Self-Hosted Security

Document clearly:

- exposed ports;
- environment variables;
- database credentials;
- TLS/reverse-proxy expectations where applicable;
- connector network requirements;
- backup/restore responsibilities.

## Supply Chain

Use lockfiles, minimal dependencies and automated dependency/security scanning where practical.

## Validation Before Real Use

- auth/authz review if enabled;
- secret handling review;
- read-only permission verification;
- data-boundary tests;
- logging/redaction review;
- dependency scan;
- API input validation;
- connector failure tests.
