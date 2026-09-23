# OpsX UI / Information Architecture

**Status:** Working MVP information architecture. Visual design system is not finalized.

## 1. Primary User

SOC Engineer.

The UI should optimize for fast operational understanding, not management reporting or customer-facing presentation.

---

## 2. Core User Journey

```text
Open OpsX
-> see customer/environment health
-> identify Critical/Warning/Unknown
-> open environment
-> understand affected area/component
-> see expected vs actual + reason + freshness/history
-> move to existing operational system if investigation/remediation is required
```

---

## 3. MVP Views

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
- infrastructure,
- integration/data health,
- recent history.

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
- recent history,
- optional reference/link to existing operational system where approved/useful.

### Integration Health

Show clearly when OpsX cannot obtain trusted data.

---

## 4. Status Presentation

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

## 5. Explainability

Avoid red/green dashboards with no reason.

A non-Healthy result should answer:

- What is wrong?
- What was expected?
- What did OpsX observe?
- Why is this Warning/Critical/Unknown?
- When was the data observed?
- Is the data current/trusted?
- Which integration supplied it?

---

## 6. History

MVP history should prioritize operational usefulness over advanced analytics.

Examples:

- recent status transitions,
- recent metric trend for relevant checks,
- last-seen/source history where useful.

---

## 7. Out of Scope UI

Initial UI does not require:

- remediation buttons,
- ticket assignment,
- acknowledgements,
- workflow builders,
- AI chat troubleshooting,
- customer self-service portal,
- management-specific role dashboard unless later requested.

---

## 8. Accessibility and Responsiveness

Once implementation begins:

- keyboard navigation,
- semantic structure,
- sufficient contrast,
- non-color status indicators,
- readable dense operational tables,
- responsive layout suitable for normal engineering workstations.

Mobile-first consumer-app design is not the priority, but views should degrade sensibly.

---

## 9. Framework

React + Vite + TypeScript is provisional.

Next.js remains possible if authentication/SSO or server-side frontend requirements justify it.
