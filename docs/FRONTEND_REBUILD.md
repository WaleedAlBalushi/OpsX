# OpsX frontend rebuild: requirements and status

Agreed 2026-11-06. Build the real React app, not a canvas. Reuse the backend. Add the minimum API where data is missing.
Work on `rebuild/v2`. Commit and push only on "push it".

**Identity:** SOC Engineering operational assurance, the first screen an engineer opens. Each customer has a dedicated
Splunk. Not a SIEM, security incident tool, CRM, contract, GRC, ITSM or cloud management tool. Test for any feature: does it
directly help a SOC Engineer monitor, detect, understand, investigate, prevent or verify an operational problem?

**Navigation:** Overview · Issues & Investigations · Customers · Telemetry · SIEM & Infrastructure · Reports · Setup.
Playbooks and Known Problems live inside investigations. Topology inside customers and infrastructure. KPIs inside
Reports. Coverage inside Telemetry. Change Approval from a problem, with a reviewer queue. Baselines in Setup.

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
| Telemetry | Tabs: Sources, Volume & Quality, Ingestion & Licensing, Delivery Verification, Coverage. Filters, search, source detail with partial visibility, thresholds, gaps. Allowance kept apart from the Splunk licence limit. Event time vs received |
| SIEM & Infrastructure | Tabs: Environments, Server Performance, Splunk Diagnostics, Scheduled Searches, Topology. Integration Unavailable, never "Splunk down" without evidence |
| Topology | Two modes: Log Flow and Resource Dependencies. Node detail: type, state, last evidence, connections, issues, relationship source. Highlights from an issue. Recorded means health not monitored. No live AWS or region map |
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

## Limits still open

- Everything was checked on test data in a temporary copy, not on the real Splunk.
- Splunk's licence limit isn't read. Approved allowance and measured usage are shown, and the page says so.
- Scheduled Searches shows each search's state, without a run-by-run history chart.
- Volume & Quality shows index-level checks only. Contributors by host and sourcetype are on Ingestion & Licensing.
- The dependency map for all customers doesn't show recorded stages or node issues yet. The customer Topology does.
- Saved searches aren't drawn on the topology.
- Report filters are 7 or 30 days. Investigation reports are exported from the investigation page.
