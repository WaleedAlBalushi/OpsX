# OpsX Integrations

**Status:** Integration framework planning. Real authoritative systems are still TBD.

## Purpose

OpsX consumes existing operational data rather than recreating the systems that generate/monitor it.

Every external provider must be isolated behind an integration adapter and normalized into OpsX domain observations.

---

## Current Expected Data Domains

| Data Domain | Authoritative System |
|---|---|
| Customer/service baseline | TBD |
| GB/day / ingestion | TBD |
| Source reporting / last event | TBD |
| Infrastructure/server health | TBD |
| AWS/cloud metrics where applicable | TBD |
| EDR/collectors/future areas | Future / TBD |

Do not convert these TBDs into assumptions.

---

## Adapter Principles

An adapter should conceptually support the capabilities it needs, such as:

- connection/credential validation,
- collection of external resources,
- collection of observations,
- provider alarm/health collection,
- integration/collection health reporting.

The exact TypeScript/Python interface is not locked until the backend stack is finalized.

---

## Read-Only Requirement

MVP real integrations are read-only.

Do not request or use write/remediation permissions merely because an API supports them.

Access requests to SOC Engineering should identify:

- exact data required,
- exact system,
- read-only permission needed,
- why it is required,
- collection frequency,
- what OpsX stores,
- how the data is used.

---

## Mock-First Requirement

For every MVP data domain, support a mock/synthetic adapter until real access is approved.

Mock adapters must pass through:

```text
adapter
-> resource mapping
-> normalization
-> persistence
-> assurance
-> integration health
```

Mocks should include failure scenarios, not only perfect Healthy data.

---

## Resource Mapping

Provider identities must map to internal OpsX `ManagedComponent` identities.

Examples:

```text
AWS i-12345 -> SERVER-01
External source 98217 -> DB-01
```

A component may have mappings in multiple integrations.

---

## Integration Health

Track separately from customer/component health:

- last attempt,
- last success,
- error/failure state,
- freshness,
- affected data domain.

Integration failure must never become false Healthy customer state.

---

## Per-Integration Documentation Template

Create one file per approved real integration.

Suggested filename:

```text
<provider-or-system>.md
```

Each file should include:

1. purpose and data domain;
2. system owner/contact role;
3. authentication method;
4. minimum read-only permissions;
5. endpoints/resources used;
6. fields collected;
7. collection frequency;
8. external resource mapping;
9. normalization mapping;
10. retry/rate-limit behavior;
11. integration-health behavior;
12. data freshness rules;
13. sensitive-data handling;
14. mock/test strategy;
15. known limitations;
16. open questions.

Never place credentials/secrets in integration documentation.
