# OpsX information architecture (2026-11-07)

Every capability has one primary home. Anywhere else shows a short summary and links to that home. A summary never
re-implements the home page. This table is the rule to check against before adding or moving a feature.

| Capability | Primary home | Summaries elsewhere | Summary links to |
|---|---|---|---|
| What needs attention now | Overview | none | each problem's investigation |
| A problem, start to recovery | Issues › investigation (`/issues/situations/:id`) | Overview row, customer row, Telemetry source drawer | the investigation |
| One alarm's raw detail | Issues › alarm (`/issues/:id`) | investigation Evidence view | the alarm |
| Sources and their condition | Telemetry › Sources | customer Telemetry tab (cards and problems only) | Telemetry, filtered |
| One source: everything about a host, index or sourcetype | Telemetry › Source detail (`/telemetry/source/:customerId/:type/:name`, API `GET /api/telemetry/sources/:customerId/:type/:name`) | source cards, source drawer, customer Telemetry cards | the source detail |
| Host by log type | Telemetry › Matrix | none | Sources |
| When sources stopped | Telemetry › History | investigation Evidence view (aligned lanes) | History |
| Volume and indexing delay | Telemetry › Volume & Quality | none | — |
| What OpsX can't verify | Telemetry › Blind Spots | Overview visibility, customer visibility | Blind Spots |
| Use against allowance, all customers | Ingestion › All Customers | Overview (only when near or over a limit), customer Ingestion tab | Ingestion |
| One customer's ingestion analysis | Ingestion › Customer Detail | the drawer on All Customers | Customer Detail |
| Approaching limits | Ingestion › Capacity Warnings | none | — |
| Splunk environment health | Splunk Operations › Environments | customer Splunk tab, Overview matrix | the environment |
| One Splunk server in depth | Splunk Operations › server page (`/infrastructure/:id`) | environment card | the server page |
| Splunk warnings and errors | Splunk Operations › Diagnostics | server page health detail | Diagnostics |
| Scheduled searches | Splunk Operations › Scheduled Searches | none | — |
| How an environment is connected | Topology › Architecture | customer Topology tab (same component) | — |
| Which logs are stored where | Topology › Telemetry Flow | none | — |
| What a failure could reach | Topology › Impact | investigation Impact view (same component) | Impact |
| What relies on a resource | Topology › Dependencies | topology inspector | Dependencies |
| Custom workflows, runs | Workflow Studio (`/workflows`) | none | — |
| Servers workflows can run commands on, and how they are reached | Workflow Studio › Servers & access (`/workflows/servers`) | Setup › Connections (SSH / SSM connections only) | Servers & access |
| Which commands workflows may run on servers | Workflow Studio › Allowed commands (`/workflows/commands`) | none | — |
| Which systems workflows read through an integration package | Workflow Studio › API integrations (`/workflows/integrations`) | Setup › Connections (HTTP API connections) | API integrations |
| Workflow approvals and what workflows did outside OpsX | Workflow Studio › Approvals & activity (`/workflows/activity`) | a run's history (waiting steps) | Approvals & activity |
| Change requests: request, approve, implement, verify, history | Change Management (`/changes`) | issue / investigation / server pages link to a new request | Change Management |
| AWS resources | AWS Operations | customer AWS tab (not connected note) | AWS Operations |
| Proof for a period | Reports | investigation print, customer Evidence tab | Reports |
| KPIs | Reports › KPIs | none | — |

## Duplicates removed in this pass

| Was | Now |
|---|---|
| Customer Telemetry tab rendered the whole Sources page | A summary: four cards and the sources needing attention, with links |
| Customer Splunk tab rendered Environments and all of Server Performance | Environment cards only. Performance lives on the server page |
| Splunk Operations showed every environment's full health detail in one block | Each server page holds its own health detail |
| Reports › Ingestion rendered the live Customer Detail page | A period report: daily use against each allowance, with CSV |
| Telemetry › Coverage repeated Blind Spots and Visibility | Removed from Telemetry. Old links open Blind Spots. The coverage table stays as a report |
| Ingestion All Customers showed one customer's full analysis when scoped | Only Customer Detail shows the full analysis |
| Investigation showed "Ruled out" in two places | One set of findings. "Not observed" replaces "Ruled out" |

## Words

| OpsX says | Meaning |
|---|---|
| Not observed | The check didn't find it in the period it read. Not proof it can't happen |
| Cannot determine | OpsX couldn't run or read this check |
| Evidence supports | The check found evidence of the problem |
| Verified (recovery) | The required healthy checks passed. Monitoring recovered. The cause may be unknown |
| Blind spot | Something important OpsX can't verify now, with the reason and the fix |
| Logical link | Seen in Splunk's data. Not a recorded network path |
