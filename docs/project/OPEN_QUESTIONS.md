# OpsX Open Questions

**Status:** Active  
**Purpose:** Track facts that require confirmation from SOC Engineering or Beyon. These items must not be guessed.

When an item is answered, move the durable answer into the appropriate authoritative document and close/update the item here.

---

## 1. Current SOC Engineering Workflow

### OQ-001 — Daily operational checks
**Question:** Which systems/tools do SOC Engineers currently open to verify the health of managed customer environments?

**Why it matters:** Confirms the real workflow OpsX should simplify and helps validate the MVP.

**Status:** TBD — Confirm with SOC Engineering

### OQ-002 — Manual vs automated checks
**Question:** Which existing health checks are manual, partially automated, or already automated?

**Why it matters:** Prevents OpsX from duplicating existing automation and identifies the highest-value gaps.

**Status:** TBD — Confirm with SOC Engineering

---

## 2. Expected Customer State / Baseline

### OQ-003 — Authoritative baseline source
**Question:** Where is the authoritative definition of what Beyon is expected to provide/manage for each customer?

Possible examples include a service package, onboarding record, CMDB, internal portal, service-management platform, database, or controlled document.

**Status:** TBD — Confirm with SOC Engineering

### OQ-004 — Baseline granularity
**Question:** Does the authoritative baseline identify individual expected resources/sources, package-level counts, or both?

**Status:** TBD — Confirm with SOC Engineering

### OQ-005 — Baseline integration
**Question:** Is the baseline available through a read-only API/database/interface, or should the MVP use controlled manual entry/import?

**Status:** TBD — Confirm with SOC Engineering

---

## 3. Ingestion Assurance

### OQ-006 — Authoritative GB/day source
**Question:** Which system is authoritative for actual customer ingestion/GB per day?

**Status:** TBD — Confirm with SOC Engineering

### OQ-007 — Ingestion history
**Question:** What historical ingestion data is available and at what granularity?

**Status:** TBD — Confirm with SOC Engineering

### OQ-008 — Capacity and behavioral rules
**Question:** Should MVP ingestion assurance evaluate only service/package limits, or also expected customer behavior over time?

**Status:** TBD — Confirm with SOC Engineering

### OQ-009 — Ingestion thresholds
**Question:** What Warning/Critical thresholds or tolerance rules should be used?

**Status:** TBD — Confirm with SOC Engineering

---

## 4. Source Assurance

### OQ-010 — Authoritative source-health system
**Question:** Which system provides the expected/actual source-reporting view and last-event information?

**Status:** TBD — Confirm with SOC Engineering

### OQ-011 — Source inventory detail
**Question:** Can OpsX obtain individual source identities, types and customer/environment mappings?

**Status:** TBD — Confirm with SOC Engineering

### OQ-012 — Source freshness thresholds
**Question:** Are source freshness/reporting thresholds already defined, and do they vary by source, source type or customer?

**Status:** TBD — Confirm with SOC Engineering

---

## 5. Infrastructure Assurance

### OQ-013 — Infrastructure monitoring platforms
**Question:** Which systems currently provide server/cloud availability, CPU, memory, disk and related health?

**Status:** TBD — Confirm with SOC Engineering

### OQ-014 — AWS/CloudWatch scope
**Question:** Where AWS is used, which CloudWatch/resource-health metrics and alarm states are relevant and accessible?

**Status:** TBD — Confirm with SOC Engineering

### OQ-015 — Existing infrastructure thresholds
**Question:** Which existing alarms/thresholds should OpsX trust rather than reimplement?

**Status:** TBD — Confirm with SOC Engineering

---

## 6. Integrations and Access

### OQ-016 — Cribl relevance
**Question:** Is Cribl part of the relevant managed environment, and if so, what operational assurance data should OpsX obtain from it?

**Status:** TBD — Confirm with SOC Engineering

### OQ-017 — Read-only APIs
**Question:** Which required systems provide approved read-only APIs, service accounts, database views, exports or other interfaces?

**Status:** TBD — Confirm with SOC Engineering

### OQ-018 — API constraints
**Question:** What rate limits, network restrictions, allowlists, authentication requirements and data-retention constraints apply?

**Status:** TBD — Confirm with SOC Engineering/Beyon

---

## 7. Pilot / Validation Environment

### OQ-019 — Pilot environment
**Question:** Will initial validation use a real managed customer, test customer, lab environment, or sanitized dataset?

**Status:** TBD — Confirm with SOC Engineering

### OQ-020 — Approved operational data
**Question:** What real operational data can the internship project access, and what must remain mocked/sanitized?

**Status:** TBD — Confirm with SOC Engineering/Beyon

---

## 8. Authentication and Authorization

### OQ-021 — Corporate identity provider
**Question:** Which Beyon SSO/identity provider should OpsX use?

**Status:** TBD — Confirm with Beyon

### OQ-022 — Authorization
**Question:** Are all SOC Engineers allowed to view all pilot environments, or are customer/environment restrictions required?

**Status:** TBD — Confirm with Beyon/SOC Engineering

---

## 9. Deployment and Operations

### OQ-023 — Hosting environment
**Question:** Where should OpsX be deployed for development, testing and eventual pilot use?

**Status:** TBD — Confirm with Beyon

### OQ-024 — Platform standards
**Question:** Does Beyon require or prefer a particular backend runtime, container platform, CI/CD system, database service or logging/monitoring platform?

**Status:** TBD — Confirm with Beyon

### OQ-025 — Network path
**Question:** From the OpsX runtime, how will approved external/internal systems be reachable?

**Status:** TBD — Confirm with Beyon

---

## 10. Data Governance

### OQ-026 — Retention
**Question:** How long should normalized observations and assurance results be retained?

**Status:** TBD — Confirm with Beyon/SOC Engineering

### OQ-027 — Sensitive data
**Question:** What customer/operational information is permitted to be stored by OpsX, and what fields must be excluded or masked?

**Status:** TBD — Confirm with Beyon

---

## Rule

If any of these answers are required for implementation and have not been confirmed:

> **Do not invent the answer. Keep the design mockable/configurable and mark the item `TBD — Confirm with SOC Engineering/Beyon`.**
