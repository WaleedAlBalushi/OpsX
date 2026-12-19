# OpsX — Issues & Investigations UX Redesign Backlog

**Status:** Deferred / discussion only  
**Priority:** High for future SOC-scale operations  
**Scope:** Issues & Investigations → Problems, Situation details, Understand, Evidence, Investigate, Impact, Recovery  
**Evidence:** User screenshots captured 22 November 2026. This is a UI/UX review, **not** a repository code audit.  
**Implementation:** **No changes now.** Preserve current investigation logic and evidence; revisit as a separate design and implementation task.

## 1. The problem

OpsX can group related alarms into situations and show investigations, but the current interface is **too noisy and difficult to scan**. A SOC analyst facing many alarms must read long paragraphs, repeated lists, and several pages of information before understanding the actual issue, its priority, its supporting evidence, and the next action.

**Design goal:** An analyst should understand **what is wrong, how widespread it is, what is known versus suspected, and what to do next** in seconds, with deeper evidence available on demand.

Do **not** solve this by hiding evidence, auto-closing alarms, or presenting guesses as confirmed root causes.

## 2. Observations from the screenshots

| Area | Observed problem | Desired behavior |
| --- | --- | --- |
| Problems list | Cards contain huge lists of sourcetypes and long cause text; cards become extremely tall. | Compact, consistent-height rows/cards with a one-line issue summary and drill-down. |
| Scale | Aster Finance shows **99 open alarms** while the view groups them into **5 active problems**. | Make **5 situations / 99 related alarms** obvious; prioritize situation-level triage. |
| Situation title | Example: **“22 log types missing on 13 hosts.”** | Keep the concise summary and add severity, start time, customer, and confidence separately. |
| Unclear ownership | The shared-path hypothesis repeats a long list of log types and says the cause is unknown. | Separate **facts**, **hypotheses**, **unknowns**, and **next verification steps**. |
| Understand tab | Several large text panels compete for attention. | One concise investigation summary above a structured evidence/next-action area. |
| Investigate tab | Each automated finding consumes a large block; repeated details make scanning hard. | Show a compact evidence checklist with expandable raw SPL and results. |
| Evidence tab | Screenshot shows an `Evidence: empty` label in the detail view while automated findings and timelines exist elsewhere. | Clarify exactly what “empty” means: no attached evidence, no query results, missing coverage, or not collected. |
| Timeline | A 24-hour chart and aligned evidence exist, but relationship to the investigated failure is hard to parse. | Mark the onset, last-seen event, evidence gaps, correlated changes, and source health with a readable legend. |
| Repeated alarm list | One situation includes **52 alarms** and lists them individually below. | Show counts and pattern summaries first, with search/filter/expand for individual alarms. |
| Right sidebar | Hypothesis repeats extremely long text and extends down the page. | Compact “Current assessment” panel with confidence and expandable explanation. |
| Unknown state | Some cards mark uncertain conditions as **Unknown**, alongside **Broken** and **Degraded**. | Distinguish health state from evidence confidence; do not imply unknown equals healthy or broken. |
| Recovery | “Recovery 0 of 3” and checks are present but the analyst has to hunt for details. | Show explicit verification checklist, last check, next check, and why recovery is blocked. |
| Investigation workflow | Understand, Evidence, Investigate, Impact, Recovery are separate but don't guide the decision clearly. | A visible **triage-to-resolution journey** with clear next suggested action and optional deep-dives. |
| Layout | Main work area is dense, with repeated long text and a narrow right column. | Responsive, task-focused layout; no horizontal overflow or unreadable side panels at half width. |

### Specific example to preserve for testing

- Customer: **Aster Finance**.
- Situation: **22 log types missing on 13 hosts**, illustrated by source `BSTOLL-L` and `stream:udp`.
- Related investigation suggests possible shared collection-path failure, **not confirmed**.
- Investigation reports last event, continued/absent host activity, other affected hosts, possible queue conditions, Splunk errors, and unknown collector/routing settings.
- Some AWS context rows are **“Not collected yet.”** These should stay explicitly unverified, rather than being treated as clean checks.
- A related Splunk disk warning is present, but the screen itself says it is **not proven** to be on the failed data path.

These values are screenshot examples, not universal platform defaults.

## 3. Proposed interaction model

### A. Triage queue: situation-first

Each row should display only:

**Severity/status · short title · customer/service · affected scope · duration · evidence confidence · owner · next action**

Example:

> **Broken** — 22 log types missing across 13 hosts  
> Aster Finance · 52 related alarms · 1d 2h · Cause **unconfirmed**  
> **Next:** Verify shared forwarder/collector path

Click to open a situation workspace. Include filters for severity, customer, service, age, owner, evidence status, affected hosts, and recoverability. Group duplicate or related alarms without losing individual evidence or IDs. Allow bulk acknowledge/assign only with explicit selection and audit history.

### B. Situation workspace: progressive disclosure

1. **Sticky compact incident header:** What failed, customer, scope, duration, priority, owner, current state, last successful data read.
2. **“What we know” (up to 3 facts):** concise, time-stamped findings with source links.
3. **“What we suspect”:** confidence-rated hypotheses, why suggested, evidence for/against; never promote to confirmed cause automatically.
4. **“What remains unknown”:** missing telemetry, permissions, device settings, or uncollected AWS context.
5. **“Next best checks”:** ordered, actionable steps; read-only checks separated from changes needing approval.
6. **Evidence/timeline:** aligned events with filters and expandable SPL/query/results.
7. **Affected entities:** compact host × sourcetype matrix and related alarms table.
8. **Recovery:** explicit acceptance checks and verification history.

The header and primary next action remain visible while the analyst explores details. Long technical evidence stays in collapsible sections, not repeated in the overview.

### C. Better visual language

- Use a **host × log-type heatmap/matrix** to show patterns (13 hosts × 22 types), with filters and drill-down.
- Use a compact **data-path diagram**: source → forwarder/collector → network → Splunk ingestion → index → scheduled searches. Mark **failed / degraded / verified healthy / not observed / not checked** distinctly.
- Use a **correlated event timeline** with event-source lanes; mark uncertainty and collection gaps.
- Show **recovery checklist progress** and latest evidence time clearly.
- Use KPI counts sparingly; every chart must answer a concrete analyst question.
- Avoid relying on color alone; pair labels and icons with color.

### D. Suggested workflow

**Detect → Group → Prioritize → Understand → Check evidence → Investigate → Assess impact → Approve action → Verify recovery → Close & report**

Provide an optional focused mode: one situation at a time, with contextual navigation to the next unresolved issue. Support quick keyboard navigation and return to the same queue filters.

## 4. Functional and evidence requirements

- Preserve every underlying alarm, history record, query, timestamp, and raw result; simplify the presentation only.
- Clearly label **Observed / Hypothesis / Not observed / Not collected / Unavailable / Verified**.
- Show why alarms were grouped; permit splitting/merging with reason and audit trail.
- Separate **severity**, **confidence**, and **investigation status**.
- Show the evidence collection time, observation window, and data freshness for each claim.
- Differentiate “no events found” from “query never ran”, “source unavailable”, and “result stale”.
- Do not present no Splunk queue blockage as proof that no upstream forwarding issue exists.
- Do not show an old read-only playbook result as a current verified finding without its timestamp.
- Enable searching/sorting by host, sourcetype, alarm, customer, and time.
- Support readable cause/impact summaries when lists contain dozens or hundreds of items.
- Keep actions like acknowledge, assign, annotate, merge, remediate, and close visible but authorization-aware.
- Do not let a UI redesign change alarm grouping, detection, or recovery business rules without separate tests and approval.

## 5. Layout / UI reference

Use the **shadcn/ui dashboard example** as a visual starting point: https://ui.shadcn.com/examples/dashboard

Follow its visual discipline (sidebar, charts, tables, spacing, clear hierarchy), but **do not** blindly copy a business analytics dashboard into a SOC workflow. Prioritize operational clarity and dense-data readability. Ensure accessible contrast, responsive tables, concise headers, and consistent components throughout the investigation experience.

## 6. Future implementation phases (not authorized now)

1. **Inventory and UX baseline:** inspect actual routes/components and measure what analysts must read/click; map data contracts and evidence states.
2. **Information architecture:** wireframe triage queue and situation workspace using representative large-scale cases.
3. **Reusable design system:** common issue/status chips, evidence cards, matrix, timelines, expandable technical details.
4. **Triage queue rebuild:** compact rows, grouping explanation, filters, ownership and prioritization.
5. **Investigation workspace rebuild:** clear summary, hypotheses, checks, impact, and recovery sections.
6. **Performance and scale:** virtualization/pagination, query limits, caching, large alarm-group loading, keyboard access.
7. **Validation:** analyst usability exercises, evidence correctness, responsive layouts, regression tests.

## 7. Acceptance criteria

- At a glance, an analyst can tell **how many situations**, **how many underlying alarms**, **how many affected hosts/log types**, and which situation needs attention first.
- On opening a situation, the **problem, evidence confidence, affected scope, and next verification step** are understandable without reading multi-paragraph cards.
- The 13-host/22-log-type scenario is represented compactly; no 22-item list appears repeatedly by default.
- A situation with 50+ alarms remains responsive, searchable, and readable.
- The difference between **unconfirmed cause** and **verified root cause** is unambiguous.
- Missing AWS/Splunk evidence is marked as **not collected/unavailable** where appropriate, not as healthy.
- Every concise summary links to raw evidence, SPL/query text, collection time, and related records.
- Analysts can acknowledge/assign, follow checks, and verify recovery without losing context.
- Full- and half-width desktop layouts work; keyboard and accessibility checks pass.
- Existing detection, grouping, audit, approvals, and recovery data remain correct.

## 8. Questions for the eventual design review

- What is the primary triage sort order: customer impact, severity, age, or SLA breach risk?
- What distinguishes a situation from a problem and from an individual alarm in the data model?
- How do we display missing data from simulation versus real telemetry?
- What evidence supports “confirmed cause” and “verified recovery” in each service?
- How much can be collapsed automatically without hiding high-risk exceptions?
- Which analyses can run read-only and which require operator authorization?

## 9. Explicit non-goals for this note

- No code changes.
- No active incident remediation.
- No alarm clearing or changing monitoring thresholds to make the dashboard look healthy.
- No claiming the present issue's root cause is verified.
- No replacing real evidence with AI-generated explanations.

**Summary:** OpsX should become a **decision-support investigation workspace**, not a page of long alarm descriptions. Keep all the evidence, but present it in a way analysts can scan, explore, act on, and verify at scale.
