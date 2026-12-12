# Route reference

> Generated from `web/src/main.tsx` and `web/src/app/nav.ts` with `node docs/tools/routes.mjs`. Don't edit by hand.

How the addresses are organised and why: [navigation.md](navigation.md).

## Sidebar

| Group | Entry | Address | Views | Question it answers | Who |
|---|---|---|---|---|---|
| Workspace | Home | `/` |  | What needs me now, across every customer? | everyone |
| Workspace | Customers | `/customers` | Customers · Servers · Splunk · Telemetry · Ingestion & licence · Baselines | What did we promise each customer, and is it delivered? | everyone |
| Workspace | Search | `/splunk/search` | Search `/splunk/search` · Library `/splunk/search/library` · Macros `/splunk/search/macros` · Runs `/splunk/search/runs` · Access `/splunk/search/access` | What does the data say, in one or many Splunks? | everyone |
| Problems | Queue | `/issues` |  | What is wrong across the fleet, why, and is it fixed? | everyone |
| Problems | Situations & maintenance | `/issues/situations` |  | What is wrong across the fleet, why, and is it fixed? | everyone |
| Infrastructure | Cloud | `/aws` | Overview `/aws` · Resources `/aws/explore` · Security `/aws/security` · Cost `/aws/cost` · Accounts `/aws/accounts` | What runs in the cloud, how is it connected, and can we recover it? | everyone |
| Infrastructure | Fleet map | `/topology` | Fleet `/topology` · Architecture `/topology/architecture` · Telemetry flow `/topology/flow` · Impact `/topology/impact` · Dependencies `/topology/relationships` · AWS network `/topology/aws` | What runs in the cloud, how is it connected, and can we recover it? | everyone |
| Infrastructure | Recovery & Portability | `/recovery` |  | What runs in the cloud, how is it connected, and can we recover it? | everyone |
| Changes | Change history | `/changes` |  | What changed, who did it, and did it work? | everyone |
| Automation | Workflows | `/workflows` | Workflows `/workflows` · Runs & approvals `/workflows/activity` | What runs by itself, and did it work? | everyone |
| Reporting | Reports | `/reports` |  | What can we prove for a period? | everyone |
| Settings | Add connection | `/connect` |  | Connections, people and the platform itself. | engineer, soc_lead, admin |
| Settings | Connections | `/connections` | Onboarding & doctor `/connections` · Manage `/connections/manage` · Notifications `/connections/notifications` · Integrations `/connections/integrations` | Connections, people and the platform itself. | everyone |
| Settings | Integrations & access | `/settings/access` |  | Connections, people and the platform itself. | everyone |
| Settings | Automation access | `/workflows/servers` | Servers & access `/workflows/servers` · Allowed commands `/workflows/commands` · API integrations `/workflows/integrations` | Connections, people and the platform itself. | everyone |
| Settings | Automatic investigations | `/settings/playbooks` |  | Connections, people and the platform itself. | everyone |
| Settings | Users & roles | `/admin/users` |  | Connections, people and the platform itself. | admin |
| Settings | Email sign-in | `/admin/email` |  | Connections, people and the platform itself. | admin |
| Settings | Audit log | `/admin/audit` |  | Connections, people and the platform itself. | soc_lead, admin |
| Settings | Platform health | `/admin/platform` |  | Connections, people and the platform itself. | soc_lead, admin |
| Settings | Lab & scenarios | `/lab` |  | Connections, people and the platform itself. | everyone |

## Pages without a sidebar entry

Reached from where they belong, and found by search (Ctrl+K) where marked.

| Page | Address | Views | In search |
|---|---|---|---|
| Servers | `/servers` |  | yes |
| Splunk | `/splunk` | Environments `/splunk` · Server performance `/splunk/performance` · Scheduled searches `/splunk/searches` · Forwarders `/splunk/forwarders` | yes |
| Telemetry | `/telemetry` | Overview `/telemetry` · Volume & quality `/telemetry/volume` · Blind spots `/telemetry/blindspots` | yes |
| Ingestion & licence | `/ingestion` | All customers `/ingestion` · Capacity warnings `/ingestion/capacity` | yes |
| Baselines | `/connections/baselines` |  | yes |
| AWS problems | `/aws/investigate` |  | no |
| Change requests | `/changes/requests` | Waiting for a decision `/changes/requests` · Scheduled `/changes/scheduled` · Decided `/changes/history` | yes |
| Operations queue | `/aws/operations` |  | yes |
| Splunk configuration access | `/splunk/config/access` |  | yes |
| Server file access | `/servers/files/access` |  | yes |
| My account | `/account` |  | yes |

## Every address

| Address | Page component | With a customer chosen | Who |
|---|---|---|---|
| `/setup` | [SetupScreen](../../web/src/app/pages/Auth.tsx) |  |  |
| `/login` | [LoginScreen](../../web/src/app/pages/Auth.tsx) |  |  |
| `*` | `Navigate` |  |  |
| `/login/password` | [ChangePasswordScreen](../../web/src/app/pages/Auth.tsx) |  |  |
| `*` | `Navigate` |  |  |
| `/login/*` | `(nothing: the sign-in gate moves on)` |  |  |
| `/setup` | `(nothing: the sign-in gate moves on)` |  |  |
| `/` | [HomePage](../../web/src/app/pages/Home.tsx) |  |  |
| `/issues` | [AlarmsPage](../../web/src/app/pages/Investigations.tsx) | opens the customer's problems |  |
| `/issues/situations` | [SituationsPage](../../web/src/app/pages/Investigations.tsx) | opens the customer's problems · situations |  |
| `/issues/situations/:id` | [SituationPage](../../web/src/app/pages/InvestigationDetail.tsx) |  |  |
| `/issues/:id` | [AlarmPage](../../web/src/app/pages/InvestigationDetail.tsx) |  |  |
| `/customers` | [CustomersPage](../../web/src/app/pages/Customers.tsx) | opens the customer's overview |  |
| `/customers/:id` | [CustomerPage](../../web/src/app/pages/Customers.tsx) |  |  |
| `/customers/:id/:section` | [CustomerPage](../../web/src/app/pages/Customers.tsx) |  |  |
| `/customers/:id/environment/:kind/:rid` | [CustomerPage](../../web/src/app/pages/Customers.tsx) |  |  |
| `/telemetry` | [TelemetryFleetPage](../../web/src/app/pages/Telemetry.tsx) |  |  |
| `/ingestion` | [IngestionPage](../../web/src/app/pages/Ingestion.tsx) | opens the customer's telemetry · ingestion |  |
| `/ingestion/detail` | [CustomerOnly](../../web/src/app/customer-route.tsx) |  |  |
| `/ingestion/capacity` | [CapacityPage](../../web/src/app/pages/Ingestion.tsx) | opens the customer's telemetry · ingestion |  |
| `/telemetry/source/:customerId/:type/:name` | [SourceDetailPage](../../web/src/app/pages/SourceDetail.tsx) |  |  |
| `/workflows` | [WorkflowsPage](../../web/src/app/pages/Workflows.tsx) |  |  |
| `/workflows/servers` | [ServersAccessPage](../../web/src/app/pages/ServersAccess.tsx) |  |  |
| `/workflows/commands` | [AllowedCommandsPage](../../web/src/app/pages/Automation.tsx) |  |  |
| `/workflows/integrations` | [ApiIntegrationsPage](../../web/src/app/pages/Automation.tsx) |  |  |
| `/workflows/activity` | [RunsApprovalsPage](../../web/src/app/pages/Automation.tsx) |  |  |
| `/workflows/:id` | [WorkflowEditorPage](../../web/src/app/pages/Workflows.tsx) |  |  |
| `/telemetry/matrix` | [TelemetryFleetPage](../../web/src/app/pages/Telemetry.tsx) |  |  |
| `/telemetry/history` | [TelemetryFleetPage](../../web/src/app/pages/Telemetry.tsx) |  |  |
| `/telemetry/blindspots` | [BlindSpotsPage](../../web/src/app/pages/Telemetry.tsx) | opens the customer's telemetry · blindspots |  |
| `/splunk/forwarders` | [ForwardersPage](../../web/src/app/pages/SplunkOps.tsx) | opens the customer's environment |  |
| `/aws` | [AwsSection](../../web/src/app/pages/Aws.tsx) |  |  |
| `/aws/:tab` | [AwsSection](../../web/src/app/pages/Aws.tsx) |  |  |
| `/aws/resource/:rowId` | [AwsResourcePage](../../web/src/app/pages/AwsResource.tsx) |  |  |
| `/aws/investigate/:id` | [AwsInvestigationV3](../../web/src/app/pages/AwsResource.tsx) |  |  |
| `/telemetry/volume` | [VolumeQualityPage](../../web/src/app/pages/Telemetry.tsx) | opens the customer's telemetry · volume |  |
| `/telemetry/delivery` | [TelemetryFleetPage](../../web/src/app/pages/Telemetry.tsx) |  |  |
| `/splunk` | [EnvironmentsPage](../../web/src/app/pages/Splunk.tsx) | opens the customer's environment |  |
| `/splunk/performance` | [ServerPerformancePage](../../web/src/app/pages/SplunkOps.tsx) | opens the customer's environment |  |
| `/splunk/diagnostics` | [DiagnosticsPage](../../web/src/app/pages/SplunkOps.tsx) | opens the customer's environment |  |
| `/splunk/searches` | [ScheduledSearchesPage](../../web/src/app/pages/SplunkOps.tsx) | opens the customer's environment |  |
| `/splunk/search` | [SearchStudioPage](../../web/src/app/pages/SearchStudio.tsx) |  |  |
| `/splunk/search/:view` | [SearchStudioPage](../../web/src/app/pages/SearchStudio.tsx) |  |  |
| `/splunk/config` | [SplunkConfigPage](../../web/src/app/pages/SplunkConfig.tsx) |  |  |
| `/splunk/config/:view` | [SplunkConfigPage](../../web/src/app/pages/SplunkConfig.tsx) |  |  |
| `/servers` | [ServersPage](../../web/src/app/pages/ServerWorkspace.tsx) | opens the customer's environment |  |
| `/servers/:id` | [ServerWorkspacePage](../../web/src/app/pages/ServerWorkspace.tsx) |  |  |
| `/servers/:id/:section` | [ServerWorkspacePage](../../web/src/app/pages/ServerWorkspace.tsx) |  |  |
| `/servers/files` | [ServerFilesPage](../../web/src/app/pages/ServerFiles.tsx) |  |  |
| `/servers/files/:view` | [ServerFilesPage](../../web/src/app/pages/ServerFiles.tsx) |  |  |
| `/connect` | [ConnectPage](../../web/src/app/pages/Connect.tsx) |  |  |
| `/connect/:id` | [ConnectPage](../../web/src/app/pages/Connect.tsx) |  |  |
| `/recovery` | [RecoveryPage](../../web/src/app/pages/Recovery.tsx) |  |  |
| `/recovery/:id` | [RecoveryPage](../../web/src/app/pages/Recovery.tsx) |  |  |
| `/topology` | [FleetPage](../../web/src/app/pages/Topology.tsx) |  |  |
| `/topology/architecture` | [ArchitecturePage](../../web/src/app/pages/Topology.tsx) | opens the customer's map |  |
| `/topology/relationships` | [DependenciesPage](../../web/src/app/pages/Topology.tsx) |  |  |
| `/topology/impact` | [ImpactPage](../../web/src/app/pages/Topology.tsx) | opens the customer's map |  |
| `/topology/flow` | [FlowPage](../../web/src/app/pages/Topology.tsx) | opens the customer's map |  |
| `/topology/aws` | [AwsNetworkPage](../../web/src/app/pages/Topology.tsx) |  |  |
| `/splunk/:id` | [EnvironmentPage](../../web/src/app/pages/Splunk.tsx) |  |  |
| `/infrastructure/:id` | `ToSplunk` |  |  |
| `/reports` | [ReportsPage](../../web/src/app/pages/Reports.tsx) |  |  |
| `/settings/playbooks` | [PlaybooksPage](../../web/src/app/pages/Automation.tsx) |  |  |
| `/changes` | [ChangeHistoryPage](../../web/src/app/pages/ChangeHistory.tsx) | opens the customer's changes |  |
| `/changes/requests` | [ChangesPage](../../web/src/app/pages/Operations.tsx) | opens the customer's changes |  |
| `/changes/scheduled` | [ChangesPage](../../web/src/app/pages/Operations.tsx) | opens the customer's changes · scheduled |  |
| `/changes/history` | [ChangesPage](../../web/src/app/pages/Operations.tsx) | opens the customer's changes · history |  |
| `/changes/new` | [ChangeShell](../../web/src/app/pages/Operations.tsx) |  |  |
| `/changes/:id` | [ChangeShell](../../web/src/app/pages/Operations.tsx) |  |  |
| `/changes/:id/edit` | [ChangeShell](../../web/src/app/pages/Operations.tsx) |  |  |
| `/changes/decide/:token` | [ChangeShell](../../web/src/app/pages/Operations.tsx) |  |  |
| `/lab` | [LabPage](../../web/src/app/pages/Lab.tsx) |  |  |
| `/settings/access` | [AccessHubPage](../../web/src/app/pages/AccessHub.tsx) |  |  |
| `/connections` | [OnboardingPage](../../web/src/app/pages/Connections.tsx) |  |  |
| `/connections/integrations` | [IntegrationsPage](../../web/src/app/pages/Connections.tsx) |  |  |
| `/connections/notifications` | [NotificationsPage](../../web/src/app/pages/Connections.tsx) |  |  |
| `/connections/manage` | [ConnectionsPage](../../web/src/app/pages/Connections.tsx) |  |  |
| `/connections/baselines` | [BaselinesPage](../../web/src/app/pages/Baselines.tsx) | opens the customer's telemetry · baselines |  |
| `/account` | [AccountPage](../../web/src/app/pages/Admin.tsx) |  |  |
| `/account/mail/callback` | [MailCallback](../../web/src/pages/MailAccounts.tsx) |  |  |
| `/admin/users` | [UsersPage](../../web/src/app/pages/Admin.tsx) |  | admin |
| `/admin/email` | [EmailSignInPage](../../web/src/app/pages/Admin.tsx) |  | admin |
| `/admin/audit` | [AuditPage](../../web/src/app/pages/Admin.tsx) |  | SOC lead, admin |
| `/admin/platform` | [PlatformPage](../../web/src/app/pages/Admin.tsx) |  | SOC lead, admin |
| `/:area` | [Pending](../../web/src/pages/Pending.tsx) |  |  |
| `*` | `Navigate` |  |  |

## Old addresses

They forward, and keep their query string.

| From | To |
|---|---|
| `/cloud` | `/aws` |
| `/coverage` | `/telemetry/blindspots` |
| `/packages/*` | `/telemetry/blindspots` |
| `/telemetry/coverage` | `/telemetry/blindspots` |
| `/telemetry/licence` | `/ingestion/detail` |
| `/telemetry/siem` | `/splunk` |
| `/siem` | `/splunk` |
| `/siem/performance` | `/splunk/performance` |
| `/siem/diagnostics` | `/splunk/diagnostics` |
| `/siem/searches` | `/splunk/searches` |
| `/siem/topology` | `/topology` |
| `/infrastructure` | `/splunk/performance` |
| `/infrastructure/map` | `/topology` |
| `/infrastructure/logs` | `/splunk/diagnostics` |
| `/kpis` | `/reports` |
| `/reports/kpis` | `/reports` |
| `/issues/changed` | `/changes` |
| `/activity` | `/changes` |
| `/playbooks` | `/settings/playbooks` |

## What each page file is for

| File | Purpose |
|---|---|
| [customer-route.tsx](../../web/src/app/customer-route.tsx) | Owner decision (30 Nov): the customer chosen in the header is a filter, not a move. A shared page (Problems, Telemetry, Splunk, Servers, Changes, Map…) stays where it was opened and shows only that customer's rows (and the shared ones it relies on); nothing redirects into the customer workspace. The workspace (/customers/:id/…) is opened on purpose, from the Customers list or a customer link. |
| [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx) | Settings › Integrations & access (S5). "Where do I set up what OpsX may read or run, and with which rights?" One place that lists every access set-up. Each one keeps its own page, rules, approvals and audit; this page only points to them, so nothing is duplicated and no permission changes here. |
| [Admin.tsx](../../web/src/app/pages/Admin.tsx) | Administration (V3). Users & roles (admin): "Who can see and do what?" Audit log (leads): "Who did what, when?" (append-only). Platform health (leads): "Is OpsX itself working? If OpsX is blind, it says so." My account. Email sign-in (admin). Owner APIs: /api/users (+ reset-password, PATCH username/name/email/role/disabled), /api/audit, /api/platform. Every change is audited by the API. |
| [Auth.tsx](../../web/src/app/pages/Auth.tsx) | Sign-in screens (V3): first admin, sign in, change password. Owner APIs: /api/auth/setup, /api/auth/login, /api/auth/password. Nothing here is remembered in the browser; the session is an HTTP-only cookie set by the API. |
| [Automation.tsx](../../web/src/app/pages/Automation.tsx) | Automation Studio (V3). Workflows, runs and approvals, playbooks, servers and access, allowed commands, API integrations. Nothing here runs by itself: every run on a server or API goes through an approved rule and, where the policy says so, an approval by someone other than the requester. All writes are audited by the API. |
| [Aws.tsx](../../web/src/app/pages/Aws.tsx) | Infrastructure & Cloud · AWS (V3). Read-only: OpsX never changes AWS from these views; every number was read from AWS by OpsX, nothing is sampled. Command Center: "What in this AWS account needs me now, and what is it touching?" (GET /api/aws/command-center). Explore. |
| [AwsResource.tsx](../../web/src/app/pages/AwsResource.tsx) | AWS Resource 360° and investigation (V3). Resource 360° (/aws/resource/:rowId): "What is this resource, how does it fit, is it healthy, what changed, and what can I do?" GET /api/aws/resource360/:rowId. One tab bar: the Workspace (relationship canvas, inspector, health, changes, cost, operations) and the evidence views (every field read from AWS, with its source). |
| [Baselines.tsx](../../web/src/app/pages/Baselines.tsx) | Technical baselines (V3). "What must OpsX monitor, and what is waiting for a decision?" Discovery proposes, an authorized person approves; nothing is expected until approved. Owner APIs: GET /api/monitoring-states, /api/baseline/changed, /api/customers/:id/baseline. |
| [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) | Change History. "What changed, who did it, where, and did it work?" One page for every change made in OpsX (recorded centrally by the API's change recorder), AWS configuration changes OpsX confirmed, workflow runs and change checks: the activity log filtered to changes (GET /api/activity?kind=changes). |
| [Connect.tsx](../../web/src/app/pages/Connect.tsx) | Add connection (ADR-0021). One question: "What is OpsX connecting right now, and does it need me?" One button, one command. The command finds out where it runs; this page only follows and asks when a person is needed. Owner API: /api/enrollments. |
| [Connections.tsx](../../web/src/app/pages/Connections.tsx) | Administration · Connections (V3). Onboarding & doctor, the connections themselves, notifications and the integration catalog. Owner APIs: /api/connections (+ /test, /discover, /notify-test, /trust-certificate), /api/onboarding/:customer, /api/customers, /api/issues. Reading is read-only; secrets are stored sealed and never returned. Writes are role-checked and audited by the API. |
| [Customers.tsx](../../web/src/app/pages/Customers.tsx) | The customer list and the customer workspace: overview, environment, telemetry, problems, evidence, set-up. |
| [Home.tsx](../../web/src/app/pages/Home.tsx) | Home · Command Center, in the OpsX design language (docs/frontend/design-language.md). Question: "What is happening, what matters, and what do I do next?" The brief answers it in one sentence; the panels below support it, each in its own shape. Read only. Owner APIs: /api/situations + /api/issues (problems), /api/portfolio, /api/console/overview, /api/ingestion/fleet, /api/aws/accounts, /api/aws/command-center. |
| [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx) | Ingestion & licensing (V3). Three limits stay apart (ADR-0025): the customer allowance (all of a customer's data), the capacity of each Splunk licence, and optional index allowances. None is derived from another. Reads: GET /api/ingestion/fleet, /api/telemetry/licence?customerId= (today's contributors and hours, from Splunk's licence log), /api/infrastructure/:id?hours=168 (disk history, for the capacity warning). |
| [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) | Investigation detail pages (V3). Alarm (/issues/:id): "Why is this not Healthy, what did OpsX already check, and what next?" GET /api/issues/:id. Situation (/issues/situations/:id): "What is the probable root cause of these alarms, what does it harm, what was ruled out, and has it recovered?" GET /api/situations/:id, /api/issues/:root, /api/issues/:root/volume. Writes (engineers and up). |
| [Investigations.tsx](../../web/src/app/pages/Investigations.tsx) | Investigations (V3). Open alarms: "What failed, and what should I open first?" One row per problem (a situation groups related alarms under one probable cause); every alarm is one click below. Situations: "Which problems share one cause, and who is handling them?" Owner APIs: GET /api/situations, /api/issues. |
| [Lab.tsx](../../web/src/app/pages/Lab.tsx) | Administration · Lab & scenarios (V3). "Does OpsX react correctly when we break things on purpose?" You cause the failure on the AWS lab by hand; OpsX proves each expected reaction from its own issues and investigations. It never sends commands to the lab. Owner APIs: GET /api/lab, POST /api/lab/runs, POST /api/lab/runs/:id/finish (not viewers), GET /api/infrastructure, GET /api/customers. |
| [Operations.tsx](../../web/src/app/pages/Operations.tsx) | Operations (V3). Change requests: "What waits for a decision?" Scheduled: "What is approved, and what still has to be done or verified?" History: "What was changed, by whom, decided by whom, with what result?" (GET /api/changes, CSV export). Activity log: "What happened, who did it, and what can't OpsX see?" (GET /api/activity, /facets, /visibility, /export). Engineers describe a change. |
| [Recovery.tsx](../../web/src/app/pages/Recovery.tsx) | Infrastructure › Recovery & Portability (ADR-0016, ADR-0026 amendment 1). One workspace: the environment as a tree to tick, Back up now, Save schedule, storage (RecoveryWorkspace.tsx). /recovery/:id keeps one server's discovery details and agent set-up. OpsX restores nothing: an engineer restores from S3 on their own. Owner API: /api/recovery. |
| [Reports.tsx](../../web/src/app/pages/Reports.tsx) | Reports: choose one, read it on screen, export it. |
| [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx) | Search. One question per view: Search: "What does this search return on each Splunk, right now?" · Library: "Which searches can we reuse, and which are approved?" · Macros: "What are this Splunk's macros, and who may change them?" · Runs: "What was searched, where, by whom, and what came back?" · Access. |
| [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx) | Server files (ADR-0015), inside a server's workspace. One question per view: Explorer: "What is on this server's disk: files, contents, owners and permissions?" · Access: "Which servers have the file reader, through what, and who may look?" Read-only. Every server, not just Splunk. The reader runs on the server as the unprivileged user opsx-fsread and hides secret values before anything leaves the server. |
| [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx) | Server workspace: one place per machine. A server is registered once (the server registry, /api/servers); its Splunk, its files (both readers, kept separate on the server) and its AWS instance link to it. Reached from a customer's Environment, Customers › Servers (All customers) or an investigation. Reads only; every action keeps its approvals (Splunk control runs through the operations engine). |
| [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx) | Automation Studio · Servers & access (V3). "Which servers can workflows run commands on, and through which execution connection?" Reaching a server allows nothing by itself: every command must pass the allow-list. Owner APIs: /api/servers, /api/servers/candidates, /api/execution-bindings, /api/customers. Writes are role-checked and audited by the API (servers: SOC lead or admin; bindings and host keys: admin). |
| [SourceDetail.tsx](../../web/src/app/pages/SourceDetail.tsx) | Telemetry · Source detail (V3). Question: "Is this source delivering everything OpsX expects from it, and since when not?" A source is a host, an index or a sourcetype of one customer, with every expectation OpsX holds about it. Reads: GET /api/telemetry/sources/:customerId/:type/:name?hours=. Write: POST /api/delivery (a bounded, read-only Splunk search that stores a signed record). Tabs live in the URL. |
| [Splunk.tsx](../../web/src/app/pages/Splunk.tsx) | Infrastructure & Cloud · Splunk (V3). Environments: "Is each customer's Splunk reachable and working?" Environment: "What does OpsX read from this Splunk, and why is it under pressure?" Lost access is "Integration unavailable", never "Splunk down". Splunk's own health (the application) and the server under it are judged apart. Owner APIs (read only). |
| [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx) | Splunk configuration, inside a Splunk's workspace. Read-only. One question per view: Explorer: "What do this Splunk's configuration files and logs say?" · Effective: "Which settings does Splunk end up with after precedence, from which file, and is that what it reports?" · Access: "Who may look, and through what?" Everything comes from the read-only reader on the Splunk server; secret values arrive already hidden. |
| [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx) | Infrastructure & Cloud · Splunk (V3), the other four views. Every read is read-only on the customer's Splunk. Server performance: "Are the servers that carry customer data healthy?" GET /api/infrastructure. Diagnostics: "What went wrong inside this Splunk, without the noise?" GET /api/logs/splunkd/:id(?range=), /lines. Scheduled searches. |
| [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx) | Telemetry workspace (V3): one frame (header + tabs) for every telemetry view. Here: the fleet overview, Matrix, History, Volume & quality, Blind spots. Sources is TelemetrySources.tsx, Delivery check is Delivery.tsx. Owner APIs: /api/telemetry/matrix, /telemetry/history, /console/volume-quality, /console/blindspots. Read only. |
| [Topology.tsx](../../web/src/app/pages/Topology.tsx) | Infrastructure & Cloud · Topology (V3). One graph from /api/topology for every view, so the fleet, a customer's architecture, telemetry flow, impact and dependencies never disagree. The canvas (topology/Canvas.tsx) gives hover cards, lit paths, zoom, pan and fit. Only recorded or discovered links are drawn; a link never gets a health colour. Writes (engineers and up, audited). |
| [Workflows.tsx](../../web/src/app/pages/Workflows.tsx) | Automation Studio · Workflows (V3). "Which workflows do we have, are they live, and how did they last run?" Owner APIs: GET /api/workflows, GET /api/workflows/catalog; create / duplicate (engineer and up), delete (SOC lead, admin). The visual editor at /workflows/:id is the existing canvas inside the V3 frame (it holds the build, test, publish and run flows). |
| [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx) | Email accounts. My account: add your own mailbox, used only when you send change emails: with an app password (Gmail, Microsoft 365 or another SMTP server; no admin step), or by OAuth when an admin set up the sign-in app. Settings › Email sign-in: the OAuth app for each provider. The provider sends the browser back to /account/mail/callback, which finishes the sign-in with the signed-in OpsX session. API. |
| [Pending.tsx](../../web/src/pages/Pending.tsx) | Every area has its own page now; any other path is not found. |