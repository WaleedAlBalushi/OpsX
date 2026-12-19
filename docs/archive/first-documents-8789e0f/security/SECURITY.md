# OpsX Security

**Status:** Working MVP security principles. Beyon-specific identity, hosting and data-governance requirements remain TBD.

## 1. Security Goals

OpsX must:

- minimize access to production systems,
- remain read-only for MVP integrations,
- protect credentials/secrets,
- maintain clear customer/environment data boundaries,
- avoid false operational conclusions when data is unavailable,
- support corporate identity/authorization requirements,
- preserve useful auditability.

---

## 2. External-System Access

MVP integrations are read-only.

Apply least privilege:

- only required systems,
- only required endpoints/resources,
- only required customer/environments,
- only required fields,
- no remediation/configuration permission.

Write actions are future scope and require a separate decision/security review.

---

## 3. Authentication

Preferred direction:

> Beyon corporate SSO / identity provider.

Exact provider/protocol is TBD.

Do not implement a custom username/password system until corporate authentication requirements are confirmed.

---

## 4. Authorization

Primary confirmed user group: SOC Engineers.

Open question:

- whether all authorized SOC Engineers can view all pilot environments,
- or whether customer/environment restrictions are required.

Design must not assume customer-facing SaaS tenancy.

---

## 5. Secrets

Never commit:

- passwords,
- API keys,
- access/refresh tokens,
- private keys,
- client secrets,
- production certificates,
- real secret values in `.env.example`.

Use environment/runtime secret configuration appropriate to the approved deployment platform.

---

## 6. Sensitive Operational Data

Repository and mock data must not contain unapproved real customer-sensitive information.

Before real integrations, confirm:

- permitted fields,
- masking requirements,
- storage/retention,
- log redaction,
- export restrictions.

Data-governance requirements are TBD with Beyon.

---

## 7. Customer / Environment Separation

All customer-scoped data must have a clear customer/environment relationship.

Application/API queries must avoid accidental cross-customer mixing.

Physical database/schema separation is not currently required unless Beyon security requirements demand it.

---

## 8. Logging

Application logs should not leak:

- credentials,
- authorization headers,
- secrets,
- unnecessarily detailed customer payloads,
- sensitive provider responses.

Errors should be useful for operations without exposing secrets.

---

## 9. Integration Failure Safety

Security and reliability overlap here:

```text
NO DATA != HEALTHY
INTEGRATION DOWN != CUSTOMER COMPONENT DOWN
```

Do not hide failures or silently fall back to Healthy.

---

## 10. Dependency / Supply-Chain Hygiene

Once implementation begins:

- pin/manage dependencies using the selected ecosystem's lockfile,
- keep dependencies minimal,
- use repository-supported vulnerability/dependency scanning where available,
- avoid unmaintained packages for core security/authentication behavior.

Exact CI/security tooling will be selected with the implementation stack.

---

## 11. Security Validation Before Pilot

At minimum:

- authentication/authorization validation,
- secret handling review,
- read-only permission verification,
- tenant/customer boundary tests,
- error/log redaction review,
- dependency scan,
- API input validation,
- integration failure tests.

---

## 12. Open Security Decisions

See `../project/OPEN_QUESTIONS.md` for:

- SSO provider/protocol,
- authorization model,
- data classification,
- retention,
- hosting/network requirements.
