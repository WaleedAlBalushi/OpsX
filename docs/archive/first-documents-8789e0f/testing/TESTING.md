# OpsX Testing Strategy

**Status:** Working strategy before implementation.

## 1. Goals

Testing must prove both normal assurance behavior and failure safety.

The highest-risk mistakes are false operational conclusions, especially false Healthy states.

---

## 2. Unit Tests

### Assurance Rules

Directly test:

- Healthy,
- Warning,
- Critical,
- Unknown,
- boundary values,
- stale data,
- missing data,
- package limit logic,
- source freshness,
- provider alarm mapping.

### Aggregation

Test:

- known Critical + partial data => Critical + Partial confidence,
- no Critical + required unavailable data => Unknown,
- Warning only => Warning,
- all required Healthy => Healthy.

### Normalization

Test provider payload -> normalized typed observation.

### Resource Mapping

Test external identity -> correct internal component.

---

## 3. Integration Tests

Test boundaries between:

- adapter and normalization,
- normalization and database,
- database and assurance engine,
- API and persistence/domain.

Use mock provider servers/fixtures; do not require production systems.

---

## 4. Adapter Contract Tests

Every adapter implementation should pass a shared contract test suite where practical.

Include:

- successful collection,
- authentication/permission failure,
- timeout,
- malformed provider response,
- partial data,
- rate-limit behavior if applicable,
- stale collection,
- external resource mapping.

---

## 5. Database Tests

Validate:

- constraints,
- customer/environment scoping,
- baseline versioning once designed,
- observation type correctness,
- latest-state queries,
- history queries,
- migrations.

---

## 6. API Tests

Validate:

- authentication/authorization once defined,
- validation,
- customer/environment filtering,
- status/confidence representation,
- errors,
- pagination/filtering,
- sensitive-data leakage.

---

## 7. Frontend Tests

Prioritize critical workflows:

- customer overview,
- non-Healthy status visibility,
- Unknown/integration failure display,
- assurance detail explanation,
- history,
- empty/error/loading states.

---

## 8. End-to-End MVP Scenarios

At minimum:

### Scenario A — Ingestion Over Limit

Expected `<= 20 GB/day`, actual `31.8` -> Critical with explanation.

### Scenario B — Missing Source

Expected source exceeds configured freshness -> Warning/Critical according to rule.

### Scenario C — Infrastructure Alarm

Provider returns high-resource alarm -> normalized infrastructure assurance.

### Scenario D — Integration Failure

Infrastructure provider unavailable -> affected area Unknown, not Healthy.

### Scenario E — Known Critical + Missing Other Data

Ingestion Critical + infrastructure unavailable -> overall Critical + Partial confidence.

### Scenario F — All Healthy

All required data fresh/in-range -> Healthy.

---

## 9. Performance Testing

Do not invent production scale.

After pilot data volumes are known, define:

- environments,
- components,
- observation rate,
- history retention,
- dashboard query targets,
- worker collection duration.

Then test measured targets.

---

## 10. Security Testing

See `../security/SECURITY.md`.

Before pilot, include:

- auth/authz tests,
- customer-boundary tests,
- secret/log leakage checks,
- dependency scanning,
- input validation.

---

## 11. Verification Commands

TBD until the toolchain is initialized.

Once frontend/backend frameworks are selected, replace this section with exact repository commands.
