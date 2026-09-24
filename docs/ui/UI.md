# OpsX UI / Information Architecture

**Status:** Working MVP information architecture plus expanded product-direction notes. Visual design system is not finalized.

## 1. Primary User

SOC Engineer.

The UI should optimize for fast operational understanding, not management reporting or customer-facing presentation.

---

## 2. Core User Journey

```text
Open OpsX
-> see customer/service-delivery health
-> identify Critical/Warning/Unknown
-> open environment/component
-> understand affected area/component
-> see expected vs actual + reason + freshness/history
-> understand responsibility and known impact where available
-> see linked external workflow context
-> move to existing operational system if investigation/remediation is required
```

---

## 3. Core Views

### Operations Overview

Show:

- overall managed-environment health,
- Healthy / Warning / Critical / Unknown counts,
- priority findings,
- recent assurance activity,
- integration/data health summary,
- latest linked external tickets where available,
- service-delivery infrastructure summary where relevant.

### Customer / Environment Overview

Show:

- customer/environment identifier,
- overall assurance status,
- data confidence/freshness signal where relevant,
- number/summary of active non-Healthy checks.

### Customer / Environment Detail

Show assurance areas:

- expected service/baseline,
- ingestion,
- sources,
- customer/service-delivery infrastructure,
- integration/data health,
- active issues,
- linked external ticket context where available,
- recent history.

### Service-Delivery Infrastructure

Show Beyon-owned/shared infrastructure relevant to managed-service delivery where approved data exists.

Useful information may include:

- component,
- type/role,
- responsibility/owner,
- assurance status,
- data confidence,
- supporting service(s),
- dependent customer environments,
- known blast radius,
- recent status/history.

### Impact / Dependency View

Where explicit dependency data exists, show relationships such as:

```text
Shared Collector
    -> Managed Service
    -> Customer Environments
```

Impact statements must be based on known relationships and must not imply unsupported root cause.

### Assurance / Issue Detail

Show:

- affected component/check,
- expected state,
- actual state,
- status,
- reason,
- when observed,
- data freshness,
- source integration,
- responsibility/owner where known,
- known dependent services/environments where relevant,
- recent history,
- optional reference/link to existing operational system where approved/useful.

### Integration Health

Show clearly when OpsX cannot obtain trusted data.

Useful information:

- integration state,
- last attempt,
- last successful collection,
- freshness,
- affected data domains,
- affected environments/components where known,
- error category/message appropriate for the user.

### Linked Tickets / External Workflow Context

OpsX may show read-only references to existing operational tickets/cases.

The UI should make clear that ticket assignment, comments, ownership and closure remain in the existing workflow platform unless a later approved design changes that boundary.

---

## 4. Prototype

The current `prototype/` directory is a static HTML/CSS/JavaScript visual sample using synthetic data only.

It exists for:

- proposal screenshots,
- concept explanation,
- SOC Engineering discussion,
- UI/workflow validation.

It is not the production frontend implementation and does not change the provisional production technology direction.

---

## 5. Status Presentation

Statuses:

- Healthy
- Warning
- Critical
- Unknown

Do not rely on color alone. Always include text/icon/label accessibility cues.

Unknown must look materially different from Healthy.

Data confidence may be:

- Complete
- Partial
- Stale
- Unavailable

Do not hide a known Critical result because another data domain is unavailable.

---

## 6. Explainability

Avoid red/green dashboards with no reason.

A non-Healthy result should answer:

- What is wrong?
- What was expected?
- What did OpsX observe?
- Why is this Warning/Critical/Unknown?
- When was the data observed?
- Is the data current/trusted?
- Which integration supplied it?
- Who is responsible for the component/service, where known?
- What known customers/services depend on it, where relevant?

---

## 7. History and Change Context

MVP history should prioritize operational usefulness over advanced analytics.

Examples:

- recent status transitions,
- recent metric trend for relevant checks,
- last-seen/source history where useful,
- important baseline or dependency changes where available.

A future useful pattern is a simple "What changed?" timeline around the beginning of an issue.

---

## 8. Future Workflows / Notifications

A future UI may include a Workflows/Notifications section using a simple pattern:

```text
Trigger -> Condition -> Approved Action
```

Examples:

- customer becomes Critical -> email/notify SOC Engineering,
- shared infrastructure remains Critical -> notify responsible team,
- integration unavailable/stale -> notify platform team,
- scheduled assurance summary -> send report.

This is future scope unless explicitly approved. The current MVP does not require a workflow builder and does not include autonomous remediation.

---

## 9. Out of Scope for Initial MVP UI

Initial production UI does not require:

- remediation buttons,
- autonomous cloud/server actions,
- full ticket assignment/management,
- acknowledgements/ownership workflow,
- full workflow builder,
- AI chat troubleshooting,
- customer self-service portal,
- management-specific role dashboard unless later requested.

---

## 10. Accessibility and Responsiveness

Once production implementation begins:

- keyboard navigation,
- semantic structure,
- sufficient contrast,
- non-color status indicators,
- readable dense operational tables,
- responsive layout suitable for normal engineering workstations.

Mobile-first consumer-app design is not the priority, but views should degrade sensibly.

---

## 11. Framework

React + Vite + TypeScript is provisional for the production frontend.

Next.js remains possible if authentication/SSO or server-side frontend requirements justify it.
