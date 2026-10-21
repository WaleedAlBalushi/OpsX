## 2026-10-21 route update

The active frontend/src/Workspace.tsx on feature/opsx-production-reshape uses these additional or changed routes:

| Route | Purpose |
|---|---|
| /host-report | DailyHostReport — expected source reporting, dated snapshots, Excel |
| /licensing | LicenseDashboard — partial host license attribution and configured limits |
| /siem | SiemAnalytics — source coverage, IndexIngestionPanel, sampled HEC-to-searchable status, SplunkFailurePanel |
| /platform | RealServerInfrastructure — real WSL LAB Linux /proc CPU/RAM/disk/uptime inventory + history |
| /platform/internal | InfrastructureCommandCenter — local OpsX Docker asset monitoring |
| /platform/tickets | Existing internal Docker health issues |
| /customers/:customerId/services/:environmentId/:serviceId | Existing ServiceWorkspace with SIEM index delivery, stage context, simulated customer resource Monitoring |
| /simulation-lab | Development route still present but hidden from main sidebar |

**Next UI work:** reuse the customer Service Monitoring tab and component views for *explicitly mapped* real host telemetry, not another global dashboard. Real WSL LAB != customer server; a Splunk host field != powered-on physical host. Older route table below predates this change.

---

# OpsX Frontend — Current Information Architecture

**Updated:** 2026-10-14 · **Mandatory style reference:** `DESIGN_SYSTEM.md`. Historical September frontend descriptions have been superseded by the React Router workspace on main.

## Global structure

`frontend/src/main.tsx` mounts `Workspace.tsx`. `Workspace.tsx` implements `BrowserRouter`, the `Shell` sidebar/toolbar, `Outlet`, theme toggle and a modal Change Approval prototype. Navigation groups: `WORKSPACE` (Overview, Customers, Assets & Devices, Customer Issues) and `SOC ENGINEERING` (Infrastructure, Internal Issues, SIEM Operations, Simulation Lab). Sidebar state is stored in browser `localStorage`; on small screens it becomes a dismissible overlay. Feature pages should not recreate a topbar.

## Route-to-component map

| Route | Component | Primary user task |
|---|---|---|
| `/` | `OperationsOverview` | Cross-customer fresh issues and inventory footprint |
| `/customers` | `CustomerWorkspace` | Find customer |
| `/customers/:customerId` | `CustomerWorkspace` | Customer services/devices/issues tabs |
| `/customers/:customerId/services/:environmentId/:serviceId` | `ServiceWorkspace` | Service pipeline, dependency/monitoring and incident investigation |
| `/customers/:customerId/devices/:deviceId` | `DeviceInvestigation` via `CustomerWorkspace` | Per-device metrics and assurance |
| `/assets` | `InventoryView` | Asset inventory |
| `/tickets` | `TicketCenter` | Customer issue search/filter |
| `/tickets/:id` | `TicketCenter` | Detailed issue/actions/history/notes |
| `/platform` | `InfrastructureCommandCenter` | Docker lab health/architecture/trends |
| `/platform/tickets` | `InternalTicketsView` | Internal incidents |
| `/siem` | `SiemAnalytics` | Index-wide Splunk operations |
| `/simulation-lab` | `SimulationLab` | BOTSv3 replay/queue health/timeline |

## Page detail

### 1. Operations Command Center
Four summary metrics for open tickets, fresh critical checks, warnings and unknown/stale. Prioritized fresh findings link to scoped investigations. Inventory footprint and stage-by-stage assurance show cross-customer context; not a source of independent per-stage physical reachability claims. Sources: `/overview`, `/assurance`, `/customer-issues`.

### 2. Customer workspace
Portfolio -> customer detail -> services/devices/issues. Customer records and current assurance drive search, counts and risk status. The `customerId` in a route provides context, **not authorization**.

### 3. Service investigation
Tabs: **Pipeline**, **Topology**, **Devices**, **Monitoring**, **Incidents**, **Evidence**. Pipeline stages `SOURCE`, `COLLECTOR`, `TRANSPORT`, `SIEM`, `PROCESSING`; stage selection shows evidence and risk drivers. Topology uses React Flow and only configured active dependencies; a selected node shows assurance, expected/actual, troubleshooting and operational events. Monitoring nests resource metrics and ingestion; Incidents includes simulated delivery and ticket timeline; Evidence includes source delivery and optional probes.

### 4. Device investigation
Tabs: **Overview**, **Metrics**, **Issues**, **Evidence**. Measurements are per-device, per-metric and per mount; 24h history includes gaps when unavailable. The device API currently chooses one active service scope where a device can have several; future improvement should allow explicit scope selection. Tickets link back to the customer Ticket Center.

### 5. Customer Ticket Center
Search by ID/customer/reason/component and filter by status, severity and customer. Issue detail contains summary and service/device links, episode history, acknowledgement, assignment and investigation notes. User-entered engineer names currently are **not authenticated actor identities**.

### 6. Internal Platform
Interactive React Flow representation of **reference** OpsX API/worker/PostgreSQL/Splunk relationships; asset selection changes six-hour Docker CPU/RAM charts. Internal assurance and internal ticket route are distinct from customer issues. Chart samples come from local Docker monitor, not customers' cloud infrastructure.

### 7. SIEM Analytics
Splunk integration selector, logical read-only connector flow, sampled six-hour trends for `_internal` 15min diagnostic counts and **rolling** 24h license metrics, expandable diagnostic events. Shared SIEM scope must not be presented as customer-specific health.

### 8. Simulation Lab
Service selector for synthetic customers. Logical BOTSv3 -> Collector -> VPN/Transport -> HEC -> OpsX flow; Collector/Transport queue status, six-hour backlog charts, cumulative HEC delivery counter and failure/recovery ticket timeline. No browser pause/resume controls, no claim of real VPN or indexed events.

### 9. Change Approval
`ChangeApprovalWizard` is triggered by shell toolbar, uses assurance/impact context, and stores proposed decisions in frontend state only. A backend/persistent workflow with authenticated identity is **not implemented**.

## Component/reuse guide

| Area | Current source | Key dependency |
|---|---|---|
| Shell | `Workspace.tsx`, `workspace.css` | React Router, Lucide |
| Overview/customer | `OperationsOverview`, `CustomerWorkspace`, `operations-v2.css` | `getJson` |
| Service | `ServiceWorkspace`, `service-workspace.css` | React Flow, assorted evidence panels |
| Device | `DeviceInvestigation`, `device-investigation.css` | Recharts |
| Tickets | `TicketCenter`, `ticket-center.css` | `CustomerTicketActions`, `InternalIssueNotes` |
| Internal | `InfrastructureCommandCenter`, `infrastructure-command.css` | React Flow, Recharts |
| SIEM | `SiemAnalytics`, `siem-analytics.css` | Recharts |
| Lab | `SimulationLab`, `simulation-lab.css` | Recharts |

There are still legacy components (`App.tsx`, `CustomersView`, `ServiceView`, etc.) in the tree. Some are referenced by old route wrappers or reused internal views; inspect actual imports before deleting. **Do not use them as the default pattern for new feature UI.**

## Visual safety states

Always show evidence availability, freshness, source and scope. Stale last-known records may remain visible only with explicit historical/unverified labeling. Do not flatten statuses across unrelated signals or silently count unknown as zero. For all new pages follow the [Design System](DESIGN_SYSTEM.md).