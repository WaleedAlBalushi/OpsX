# OpsX MVP Scope

**Status:** Working scope  
**Primary user:** SOC Engineer

## MVP Goal

Prove that OpsX can provide SOC Engineering with one reliable operational view of selected managed customer environments by comparing expected service state against live security/telemetry and infrastructure health, automatically detecting meaningful discrepancies, and explaining what requires attention.

The MVP is successful if it proves the **assurance model**, not if it integrates every customer technology.

---

## In Scope

### 1. Customer / Environment Overview

- Show selected pilot customer environments.
- Show current overall assurance state.
- Make unhealthy, degraded and unknown environments easy to identify.

### 2. Expected vs Actual

- Maintain or receive an approved expected-state baseline.
- Compare expected state with current observed state.
- Explain mismatches.

### 3. Ingestion Assurance

- Actual GB/day.
- Package/capacity limit comparison.
- Warning/Critical conditions from configurable rules.
- Detect near-zero or significantly reduced ingestion where a usable rule/baseline is available.
- Preserve room for behavioral baselines without requiring advanced anomaly detection.

### 4. Source Assurance

- Expected source inventory where available.
- Current reporting state.
- Last-seen/last-event time.
- Configurable freshness threshold per source or source type.
- Derived summary such as `18/20 reporting`.

### 5. Infrastructure Assurance

- Availability.
- CPU.
- Memory.
- Disk/storage.
- Existing provider/monitoring health or alarm state where available.
- Configurable OpsX thresholds only where needed.

### 6. Explainable Issue Visibility

Each assurance result should be able to communicate, where applicable:

- customer/environment,
- component,
- check type,
- expected state/value,
- actual state/value,
- assurance status,
- reason,
- observed time,
- evaluation time,
- data freshness,
- source integration.

### 7. Integration and Data Health

- Track whether required integrations are reachable.
- Track last successful collection.
- Detect stale or unavailable data.
- Never treat missing integration data as Healthy.

### 8. Recent History

- Keep normalized observations and assurance results needed to understand recent changes.
- Support questions such as:
  - When did this become unhealthy?
  - What observation caused the result?
  - What rule was applied?

### 9. Read-Only External Access

- MVP production integrations must be read-only.
- No remediation or production configuration changes.

### 10. Mock-First Development

- Full core flow must work with mock/synthetic/sanitized data.
- Mock and real adapters must use the same internal contracts.
- Real approved integrations should replace mocks without redesigning core OpsX.

---

## Assurance States

- **Healthy** — required checks are available and within expected limits.
- **Warning** — degraded, approaching a limit, stale, or partially missing condition requiring attention.
- **Critical** — significant required service/source/component issue or major limit violation.
- **Unknown** — OpsX cannot confidently determine health because required data is missing, stale, or unavailable.

Assurance status is separate from data confidence.

---

## Explicitly Out of Scope for Initial MVP

- automatic remediation,
- production configuration changes,
- engineering workflow automation,
- guided troubleshooting as a full workflow system,
- AI-generated health decisions,
- AI root-cause determination,
- ticket management,
- acknowledgement/ownership workflow,
- advanced machine-learning anomaly detection,
- complete EDR event ingestion,
- support for every EDR vendor,
- support for every cloud provider,
- support for every customer technology,
- deep SIEM functionality,
- threat investigation,
- replacing Orryx,
- customer-facing SaaS tenancy,
- microservice architecture.

These may become future capabilities if the assurance MVP proves useful.

---

## MVP Success Criteria

The pilot/demo should show that a SOC Engineer can:

1. select a managed customer/environment;
2. understand the approved expected state;
3. see current ingestion/source/infrastructure health from integrated or realistic data;
4. see automatically evaluated discrepancies;
5. understand why each non-Healthy state exists;
6. distinguish customer problems from OpsX integration/data problems;
7. view enough recent history to understand when a condition changed;
8. use OpsX as a first operational view before moving to existing systems for investigation/remediation.

Real Beyon data is preferred for validation if approved, but the architecture must remain demonstrable with sanitized/test data if access is constrained.
