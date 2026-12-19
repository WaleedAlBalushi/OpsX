# OpsX API

**Status:** API design principles and draft resource groups. Exact routes/contracts are not locked.

## 1. Purpose

The backend API exposes OpsX domain information to the web frontend.

The frontend should consume normalized OpsX concepts, not vendor-specific API schemas.

---

## 2. API Principles

- domain-oriented,
- version/compatibility strategy to be selected before external consumers exist,
- consistent validation/error responses,
- customer/environment scoping on relevant resources,
- timestamps use an explicit standard/timezone representation,
- no secrets/provider credentials returned,
- provider-specific payloads avoided unless explicitly needed,
- current status plus explainability/freshness.

---

## 3. Draft Resource Groups

Potential resources:

```text
customers
environments
baselines
components
assurance-results
ingestion-assurance
source-assurance
infrastructure-assurance
integrations
integration-health
history
```

These are conceptual API areas, not finalized endpoint paths.

---

## 4. Important Response Concepts

An assurance response should be able to represent:

- status,
- data confidence,
- reason,
- expected value/state,
- actual value/state,
- observed time,
- evaluated time,
- freshness,
- component/environment scope.

Integration-health responses must be visibly distinct from customer/component health.

---

## 5. Error Model

API errors should distinguish, where useful:

- invalid request,
- authentication failure,
- authorization failure,
- resource not found,
- conflict/version issue,
- internal OpsX error,
- dependency/integration data unavailable.

Do not expose sensitive internal stack traces or credentials.

---

## 6. Authentication

TBD with Beyon.

The API design must accommodate corporate SSO/identity without locking a custom authentication scheme prematurely.

---

## 7. Pagination / Filtering

Historical/observation/result resources are likely to require:

- time range,
- customer/environment filters,
- status filters,
- component/check type,
- pagination.

Exact query contracts should be designed from frontend use cases and pilot data volume.

---

## 8. OpenAPI

If the selected backend framework supports generated OpenAPI, use it as executable API documentation once implementation starts.

Generated OpenAPI does not replace this document's architectural/API conventions.

---

## 9. Next API Design Task

After the detailed domain model is complete:

1. identify the minimum frontend read use cases;
2. define resource boundaries;
3. define request/response schemas;
4. define authentication/authorization handling;
5. define standard errors;
6. generate/validate OpenAPI from implementation.
