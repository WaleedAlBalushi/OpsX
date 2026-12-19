# Engineering workspaces (2026-11-06)

Direction: dedicated workspaces on one assurance model. Stages 1 to 3 built. Stages 4 to 6 need AWS access approval.

## New navigation
Operations: Overview, Issues & Investigations, Customers. Monitoring: Telemetry, Ingestion & Licensing, Splunk Operations,
AWS Operations. Engineering: Topology & Dependencies, Reports & KPIs. Configuration: Setup & Administration.
Old `/siem` and `/telemetry/licence` links redirect.

## Stage 1: Topology & Dependencies
- One model: `topology-model.ts`, `topology.ts`, `/api/topology`. The workspace, customer tab and investigations all use it.
- Fleet, Customer Architecture (editable), Resource Relationships, Impact View.
- Zoom, pan, search, filter, saved positions, recorded components and typed links, evidence panel, links to investigations.
- Edits need the engineer, SOC lead or admin role and are audited. Discovered resources can't be edited.
- Resources are labelled Monitored, Observed or Configured.
- Impact splits reached resources into confirmed, possible and clear, each by its own evidence. Never a root cause.
- Hosts fold into groups, problem hosts stay visible, so large customers still draw.
- `recorded_dependencies` was copied to `topology_nodes` and retired. Drop it in a later migration.
- Removed: `GET /map`, `GET /customers/:id/topology`, `POST/DELETE /customers/:id/dependencies`.

## Stage 2: existing areas
- Telemetry: host and log type Matrix, reporting History, Blind Spots.
- Ingestion & Licensing: own area, all-customer comparison, abnormal volume against the median day, labelled day estimate,
  Capacity Warnings (allowance, licence, disk). Splunk licence capacity is read and kept apart from allowance.
- Splunk Operations: renamed, Forwarders tab.
- Investigation: aligned evidence lanes, AWS rows marked Not connected, before and after, impact panel.
- What Changed timeline. Resource search covers hosts, indexes, log types, forwarders and recorded components.
- Customer workspace: Ingestion and AWS tabs.

## Stage 3: AWS Operations prepared
- `docs/AWS_OPERATIONS_DESIGN.md`, seven screens at `/aws`. No connector, no sample data.

## Not done
- No real AWS evidence. AWS isn't in Issues, Reports or Overview yet, because none exists.
- Licence capacity read isn't tested on a real Splunk, and its required capability is unconfirmed.
- Disk warnings read 7 days from each Splunk when the page opens, one at a time, using the existing cached read.
- The map of AWS Regions waits for real inventory.
- Reports have no blind spot report yet.
- All checks ran on test data in a throwaway stack.
