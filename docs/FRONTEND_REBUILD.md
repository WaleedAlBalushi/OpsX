# OpsX frontend rebuild: requirements and status

Agreed 2026-11-06. Build the real React app, not a canvas. Reuse the backend. Add the minimum API where data is missing.
Work on `rebuild/v2`. Commit and push only on "push it".

**Identity:** SOC Engineering operational assurance, the first screen an engineer opens. Each customer has a dedicated
Splunk. Not a SIEM, security incident tool, CRM, contract, GRC, ITSM or cloud management tool. Test for any feature: does it
directly help a SOC Engineer monitor, detect, understand, investigate, prevent or verify an operational problem?

**Navigation (updated 2026-11-06):** Operations: Overview, Issues & Investigations, Customers. Monitoring: Telemetry,
Ingestion & Licensing, Splunk Operations, AWS Operations. Engineering: Topology & Dependencies, Reports & KPIs.
Configuration: Setup & Administration. Each tab is a view of the one assurance model, not a separate engine. See
`docs/progress/2026-11-06-engineering-workspaces.md`.

**Global header:** customer selector, time window, last successful check, integration visibility, refresh. Customer
scope stays across pages. Dark and light. Works on small screens.

**Rules:** summary first, details on demand. Charts answer real questions. Real data only. Every value has unit, period,
source, threshold and freshness. Unknown is visible, never zero or Healthy. Problems first. Keep technical depth. Links
open the exact issue or resource.

| Screen | Must have |
|---|---|
| Overview | Summary, customer assurance matrix (Telemetry, SIEM health, Ingestion, Infrastructure, Active problems; each cell links), what needs attention (customer, what failed, start, duration, severity, evidence confidence, affected, status), activity timeline 6 h / 24 h / 7 d, monitoring visibility |
| Issues | Filters (customer, severity, state, area, active/recovering/resolved, time, assignee), situations group alarms, every alarm reachable |
| Investigation | Summary with expected vs measured, evidence, automated findings, facts/hypotheses/ruled out, impact topology, timeline, known problems, linked change request, recovery checks, export, chart marking the problem start |
| Customers | Portfolio (Splunk, attention, telemetry, SIEM, ingestion, situations, last check). Workspace tabs: Overview, Telemetry, SIEM & Infrastructure, Topology, Technical Evidence, Monitoring Setup |
| Telemetry | Tabs: Sources, Matrix, History, Volume & Quality, Delivery Verification, Coverage, Blind Spots. Filters, search, source detail with partial visibility, thresholds, gaps. Allowance kept apart from the Splunk licence limit. Event time vs received |
| Splunk Operations | Tabs: Environments, Server Performance, Splunk Diagnostics, Scheduled Searches, Forwarders. Integration Unavailable, never "Splunk down" without evidence |
| Topology & Dependencies | Tabs: Fleet, Customer Architecture, Resource Relationships, Impact View. Node detail: type, state, last evidence, connections, issues, relationship source. Highlights from an issue. Recorded means health not monitored |
| Reports | Host Not Reporting, Ingestion & Licensing, Operational Health, Investigation Evidence, Monitoring Coverage, KPIs with formula and limits. Time filters, CSV, print |
| Setup | Connections, Technical Baselines, Notifications, Administration, Lab. Flow: Register Customer → Connect Splunk → Discover → Review Expectations → Begin Assurance. No agreements |

**Deliver:** rebuilt screens, consistent design, real charts, connected investigation, customer views, topology, reports,
working links, kept depth, build and test results, list of changes and limits, screenshots of the running app.

| Batch | Scope | Status |
|---|---|---|
| 1 | Shell, Overview, Issues, Investigation | Built |
| 2 | Customers | Built |
| 3 | Telemetry | Built, see limits |
| 4 | SIEM & Infrastructure, Topology | Built, see limits |
| 5 | Reports, supporting workflows, Setup | Built |
| 6 | Integration and verification, screenshots | Done on test data; real Splunk check still open |
| 7 | "Signal Deck" dashboards: Overview, Customers, Customer detail, Ingestion (`console/deck.tsx`) | Built on test data; other workspaces next |
| 7.1 | Refinement steps 1–2: customer cards, customer Telemetry / Ingestion / Splunk summaries | Checked on a temporary local Splunk; AWS lab check pending |
| 7.2 | Refinement step 3: source cards, Source Detail page and API | Checked on a temporary local Splunk; AWS lab check pending |
| 7.3 | Refinement steps 4–6: Matrix, History, Volume, Splunk environments, Issues cards, ingestion comparison, Topology links, Reports | Checked on a temporary local Splunk; AWS lab check pending |
| 8 | Workflow Studio Phase 1: engine, runner, nodes, Studio UI (`/workflows`) | Checked on a temporary local Splunk; lab check pending |

## Limits still open

- Everything was checked on test data in a temporary copy, not on the real Splunk.
- Splunk's licence capacity is now read, but never tested on a real Splunk. Which Splunk capability it needs is unconfirmed.
- Scheduled Searches shows each search's state, without a run-by-run history chart.
- Volume & Quality shows index-level checks only. Contributors by host and sourcetype are on Ingestion & Licensing.
- Scheduled searches are on the topology as resources, but which index each one reads isn't recorded.
- Report filters are 7 or 30 days. Investigation reports are exported from the investigation page.
