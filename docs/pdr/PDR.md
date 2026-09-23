# OpsX Project Design Review (PDR)

**Status:** Working shell — NOT final  
**Project:** OpsX — SOC Engineering Operations & Assurance Platform

This document must not be treated as the final PDR yet. It is a consolidation point for the design once the remaining technical design and Beyon-specific dependencies are resolved.

Authoritative detailed topics currently live in the linked repository documentation.

---

## 1. Executive Summary

See `../../README.md`.

Working objective:

> OpsX provides SOC Engineering with a centralized, read-only operational assurance view of selected managed customer environments by comparing expected service state against live security/telemetry and infrastructure health.

---

## 2. Problem and Objective

See:

- `../../README.md`
- `../project/MVP_SCOPE.md`

Still validate the exact current manual workflow with SOC Engineering.

---

## 3. Users and Use Cases

Primary confirmed MVP user:

- SOC Engineer.

Management/customer-facing roles are not currently separate MVP user requirements.

---

## 4. MVP Scope

Authoritative scope:

- `../project/MVP_SCOPE.md`

---

## 5. Out of Scope

Authoritative scope:

- `../project/MVP_SCOPE.md`

---

## 6. Architecture

See:

- `../architecture/ARCHITECTURE.md`
- `../architecture/DATA_FLOW.md`
- `../architecture/diagrams/OPSX_OVERVIEW.md`

---

## 7. Assurance Model

See:

- `../architecture/ASSURANCE_MODEL.md`

---

## 8. Data Model

See:

- `../architecture/DATA_MODEL.md`

**PDR completion blocker:** detailed PostgreSQL model/schema is not yet finalized.

---

## 9. Integrations and Required Access

See:

- `../integrations/README.md`
- `../project/OPEN_QUESTIONS.md`

**PDR completion blockers include:**

- authoritative baseline source,
- ingestion system,
- source-health system,
- infrastructure systems,
- approved read-only APIs/access,
- pilot environment.

---

## 10. Security and Authentication

See:

- `../security/SECURITY.md`

**TBD with Beyon:**

- SSO/identity provider,
- authorization model,
- sensitive-data handling requirements.

---

## 11. API

See:

- `../api/API.md`

Final API contract follows the detailed domain model.

---

## 12. Frontend / UX

See:

- `../ui/UI.md`

---

## 13. Deployment and Environments

See:

- `../deployment/DEPLOYMENT.md`

Hosting/platform remains TBD with Beyon.

---

## 14. Testing and Validation

See:

- `../testing/TESTING.md`

---

## 15. Monitoring / Observability

See:

- `../observability/OBSERVABILITY.md`

---

## 16. Risks and Dependencies

Current major dependencies:

- unknown authoritative Beyon data systems,
- access approval,
- pilot environment,
- thresholds/business rules,
- SSO/deployment standards.

Authoritative tracker:

- `../project/OPEN_QUESTIONS.md`

Additional technical risks should be added as design/implementation progresses.

---

## 17. Development Plan

See:

- `../project/ROADMAP.md`

---

## 18. Architecture Decisions

See:

- `../decisions/`

---

## 19. AI-Assisted Development / Context Continuity

The repository is the source of truth.

A new coding agent should:

1. read `../../AGENTS.md`;
2. read `../../README.md`;
3. read `../project/CURRENT_STATE.md`;
4. retrieve relevant topic docs/ADRs;
5. inspect source/tests;
6. continue the documented next task.

Detailed agent rules live in `AGENTS.md`, not in this PDR.

---

## 20. PDR Completion Checklist

Before this document is promoted from working shell to final/review-ready PDR:

- [ ] detailed domain/PostgreSQL model completed;
- [ ] frontend/backend technology choice confirmed or justified as provisional;
- [ ] authentication/authorization requirements confirmed;
- [ ] deployment/environment expectations confirmed;
- [ ] authoritative baseline source confirmed or MVP manual-import approach approved;
- [ ] ingestion source confirmed;
- [ ] source-health source confirmed;
- [ ] infrastructure monitoring source confirmed;
- [ ] pilot/test environment confirmed;
- [ ] minimum read-only access matrix prepared;
- [ ] initial operational thresholds/rule ownership clarified;
- [ ] testing strategy reviewed;
- [ ] security requirements reviewed;
- [ ] major risks documented;
- [ ] diagrams and linked docs reconciled;
- [ ] SOC Engineering feedback incorporated.

Until these are complete, this file remains a working shell rather than the final PDR.
