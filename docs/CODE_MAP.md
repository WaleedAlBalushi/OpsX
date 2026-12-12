# OpsX code map

Where every part of OpsX lives, and the exact files to touch for common changes, in small steps. **Read this
before searching the repo.** Update it in the same commit whenever a file is added, moved or renamed (the checker at
the end lists unmapped files).

Paths: server files are under `server/src/`, web files under `web/src/` unless written in full.

## 0. Start here (keeps token use low)

1. Find your task in the table below; open only the section and the one doc it names.
2. Go to the files listed there. Don't read README, ROADMAP or the plans unless the task is about them.
3. Search the repo only when the map has no answer, then add the answer to this map.

| Task | Map section | The one doc to open (if needed) |
|---|---|---|
| Fix or change a page | §2, recipe 5.4 | `docs/design/DESIGN_LANGUAGE.md` (the approved look: layout, colours, shapes, components, checklist), then `docs/UI_GUIDE.md` |
| Product redesign (2026-11-18, proposal) | — | `docs/REDESIGN_PLAN.md` |
| Where a feature belongs / moving one; sidebar, tabs, breadcrumbs, redirects | §3, recipe 5.4 | `docs/rebuild/NAVIGATION_MAP.md` (V3 route and capability map; code: `web/src/app/nav.ts`) |
| Phases 2–5 (Splunk Control Center, Search Studio, Config Explorer, Cloud Financial Intelligence) | — | `docs/rebuild/PHASES_2_5.md` (Phases 2–3 built; 4–5 planned; Phase 6 postponed) |
| Saved/parameterised SPL, multi-Splunk runs, Splunk macros (Phase 3) | §3 "Search studio" | `docs/decisions/ADR-0012-splunk-search-studio.md`; set-up `docs/runbooks/search-studio.md` |
| Splunk configuration files, btool effective settings, the read-only reader (Phase 4) | §3 "Configuration Explorer" | `docs/decisions/ADR-0014-splunk-config-explorer.md`; set-up `docs/runbooks/splunk-config.md` |
| Browsing any server's files (read-only file reader, scope, protected files) | §3 "Server files" | `docs/decisions/ADR-0015-server-file-explorer.md`; set-up `docs/runbooks/server-files.md` |
| Add connection: the one command, the AWS account, servers and their Splunk (Phase 8) | §3 "Add connection" | `docs/decisions/ADR-0021-one-connection-command.md`, engine: `ADR-0018`; use `docs/runbooks/connect-environment.md` |
| Environment recovery (Phase 6): discovery of every resource, protection, scoped policies, OpsX's own backup, migration manifests; the recovery agent | §3 "Environment recovery" | `docs/decisions/ADR-0026-environment-recovery.md`, `docs/decisions/ADR-0016-server-recovery-packages.md` (design `docs/rebuild/PHASE6_RECOVERY_DESIGN.md`); set-up `docs/runbooks/recovery.md` |
| Splunk start/stop/restart, status, splunkd.log (Phase 2) | §3 "Splunk service control" | `docs/decisions/ADR-0011-splunk-service-control.md`; set-up `docs/runbooks/splunk-control.md` |
| Check or status logic | §3, recipe 5.2 | `docs/ASSURANCE_CHECKS.md` |
| AWS Operations | §4, recipe 5.1 | `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md`; set-up: `docs/runbooks/aws-account-intelligence.md` |
| Activity Log, AWS Control Center, Backup & Recovery, Templates & Migration (all built) | §3 | `docs/CLOUD_OPERATIONS_PLAN.md`, ADR-0010; set-up: `docs/runbooks/aws-control-center.md` |
| Change Management | §3 | `docs/CHANGE_MANAGEMENT_PLAN.md`; email: `docs/runbooks/change-approval-email.md` |
| Workflow Studio, remote commands | §3, recipe 5.7 | `docs/WORKFLOW_STUDIO_DESIGN.md`, `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md`, `docs/runbooks/remote-commands.md` |
| API route, DB change, job | recipes 5.3, 5.5, 5.8 | — |
| Install, run, Splunk set-up | — | `docs/runbooks/run-opsx.md`, `docs/runbooks/splunk-setup.md` |
| Planning, status, what's next | — | `docs/ROADMAP.md` (short); done work and decisions: `docs/progress/HISTORY.md` |
| UX principles (rarely) | — | `docs/DESIGN_PRINCIPLES.md` (UI guide wins when they differ) |
| Architecture decision | — | `docs/decisions/` (ADRs) |
| Parked ideas | — | `docs/ideas/` |

`docs/progress/` holds dated milestone notes: history only, never needed to make a change.

## 1. Find anything in 3 steps

1. **From a URL** → the page file (table §2).
2. **From the page** → its owner API: each page's header comment says `Owner API: GET /api/...`; `api.ts` calls it.
3. **From the API path** → the controller: `@Controller("x")` + `@Get("y")` = `/api/x/y`. Search the controller list
   in `main.ts` (`grep -n '@Controller("aws' server/src -r`).

## 2. URL → page → main server file

| URL | Web page (`web/src/pages/`) | Server (`server/src/`) |
|---|---|---|
| `/` | V3: `app/pages/Home.tsx` (design language; previous V3 Home `app/pages/CommandCenter.tsx` at `/home/previous`); old: `Overview.tsx`, `console/Visibility.tsx` | `assurance/console.controller.ts`, `states.ts`, `aws/intel.controller.ts` |
| `/issues`, `/issues/:id` | `Issues.tsx`, `IssueWhy.tsx`, `Investigation.tsx` (playbook run) | `assurance/work.controller.ts`, `playbooks.ts`, `investigate.ts` |
| `/issues/situations[/:id]` | `Situations.tsx`, `SituationDetail.tsx` | `assurance/situations.ts`, `correlate.ts`, `situations.controller.ts` |
| `/changes` (Changes › Change history; `/activity`, `/issues/changed` redirect here) | `app/pages/ChangeHistory.tsx` (all changes, Shared with me, Sent by me), `app/send-to-manager.tsx` (sheet, buttons, the note after each change) | `activity/activity.controller.ts` (`?kind=changes`, `?audit=`), `activity/change-history.controller.ts` (`/api/change-history/*`), `change-recorder.ts` (every write recorded) |
| `/customers[/:id]` | `Customers.tsx` (`CustomerDetail`), `CustomerViews.tsx`, `CustomerTelemetry.tsx` | `setup/catalog.controller.ts`, `assurance/service.controller.ts` |
| `/telemetry` | `Telemetry.tsx` (`TelemetrySources`), `console/SourceTable.tsx`, `console/SourceCards.tsx` | `assurance/views.controller.ts`, `charts.controller.ts` |
| `/telemetry` (fleet overview, one row per customer; part 2), `/telemetry/volume`, `/blindspots`; a customer's Matrix and History (`/customers/:id/telemetry?mode=matrix\|history`; the old shared addresses open the overview or the chosen customer) | `app/pages/Telemetry.tsx` (`TelemetryFleetPage`, `MatrixPage`, `HistoryPage`), shared `app/matrix.tsx` (`StateMatrix`, also AWS coverage), `app/export.ts` (CSV / PNG / print with scope, filters, time) | `assurance/workspaces.ts`, `workspaces.controller.ts` (`telemetry/fleet`, `matrix`, `history`) |
| `/telemetry/volume` | `VolumeQuality.tsx` | `assurance/console.controller.ts` (`console/volume-quality`) |
| Delivery check (`/customers/:id/telemetry?mode=delivery`; `/telemetry/delivery` opens the overview) | `app/pages/Delivery.tsx` | `assurance/delivery.ts`, `delivery.controller.ts` |
| `/telemetry/sources/...` (source detail) | `SourceDetail.tsx` | `assurance/charts.controller.ts` |
| `/ingestion`, `/ingestion/detail`, `/ingestion/capacity` | `Ingestion.tsx`, `CustomerAllowance.tsx` (customer allowance panel + sheet, ADR-0025), `Telemetry.tsx` (`TelemetryLicence`), `LicenceView.tsx`, `AllowanceEditor.tsx`, `Why.tsx`, `ingestion-tabs.ts` | `assurance/investigate.ts`, `connectors/splunk-reads.ts` (`readScopeUsage`, `readScopeHourly`), `assurance/customer-ingestion.controller.ts` (`/api/customers/:id/ingestion`, `/ingestion-scope`), `customer-usage.ts` (pure), `customer-resources.ts` (`OWNS_INDEX`); migration `202612221000_customer_indexes.sql` |
| `/splunk` | `Environments.tsx` | `setup/connections.controller.ts`, `assurance/views.controller.ts` |
| `/splunk/performance`, `/infrastructure/:id` | `Infrastructure.tsx` (`ServerWhy`), helpers `web/src/facts.ts`, `web/src/forecast.ts` (estimates) | `assurance/views.controller.ts` |
| One Splunk environment's workspace: a customer's at `/customers/:cid/environment/splunk/:id` (part 5), a shared one at `/splunk/:id?tab=overview\|performance\|health\|control\|diagnostics\|config` (part 4; `/infrastructure/:id` forwards; `/splunk/config?splunk=` forwards to `tab=config`) | `app/pages/Splunk.tsx` (`SplunkWorkspace`, `EnvironmentPage` forwards a customer's, `CustomerSplunkV3` cards), configuration from `SplunkConfig.tsx` (`FileExplorer`, `EffectiveView`) and `SplunkConfigEdit.tsx` (`ChangesView`) | `assurance/views.controller.ts`, `splunk-config/config.controller.ts` |
| Splunk diagnostics: a Splunk server's Diagnostics view (`/splunk/:id?tab=diagnostics`; `/splunk/diagnostics` redirects there) | `app/pages/SplunkOps.tsx` (`SplunkDiagnostics`), `app/pages/Splunk.tsx` (`EnvironmentPage` views) | `assurance/logs.controller.ts` (`errorKind`), `splunkd-patterns.ts`, `connectors/splunkd-log.ts`, `connectors/http.ts` (a connect failure is `unreachable`, not `timeout`) |
| `/splunk/searches` | `Searches.tsx` | `assurance/views.controller.ts` (`telemetry/scheduled-searches`), `cron.ts` |
| `/splunk/forwarders` | `Forwarders.tsx` | `assurance/workspaces.controller.ts` |
| `/customers/:id/:section` (customer workspace), `/servers`, `/servers/:id/:section` (server workspace, IA restructure S1) | `app/pages/Customers.tsx` (`CustomerPage` sections, `CustomerEnvironment`), `app/pages/ServerWorkspace.tsx` (`ServersPage` and `CustomerServers` as cards with a compact list, `accessOf`: files and commands are separate capabilities; `ServerWorkspacePage`) | `execution/servers.controller.ts`, `splunk-config/config.controller.ts` (`targets`), `server-files/server-files.controller.ts` (`targets`) |
| `/aws`, `/aws/:tab`, `/aws/resource/:rowId`, `/aws/investigate/:id` | `AwsOperations.tsx` (7 sections, old tab URLs redirect), `AwsCommandCenter.tsx` (Situation Room), `AwsInvestigation.tsx` (one investigation per problem; `SecurityInvestigations` is Security's default view), `AwsResource360.tsx` + `AwsResourceWorkspace.tsx` (+ files in §4) | `aws/aws.controller.ts`, `aws/billing.controller.ts` |
| `/topology`, `/topology/impact`, `/topology/flow` | `Topology.tsx`, `topology/Canvas.tsx` (drawing), `topology/NodePanel.tsx`, `topology/model.ts` | `assurance/topology-model.ts`, `topology.ts`, `topology.controller.ts` |
| `/workflows[/:id]` | `WorkflowStudio.tsx`, `WorkflowParts.tsx` | `workflows/` (§3) |
| `/workflows/servers`, `/commands`, `/integrations`, `/activity` | `ServersAccess.tsx`, `AllowedCommands.tsx`, `ApiIntegrations.tsx`, `WorkflowActivity.tsx` | `execution/` (§3) |
| `/changes/requests`, `/changes/scheduled`, `/changes/history`, `/changes/new`, `/changes/:id[/edit]`, `/changes/decide/:token` (change requests: no sidebar entry, reached from Change history) | `app/pages/Operations.tsx` (`ChangesPage`), `ChangeForm.tsx`, `ChangeDetail.tsx`, `ChangeEvidence.tsx`, `ChangeNotify.tsx`, `ChangeDecide.tsx`, `ChangeShared.tsx` | `assurance/changes.controller.ts` (§3) |
| `/reports` (`/reports/kpis`, `/kpis` redirect here; the KPIs page is gone, its response times are on Situations: `app/response-times.tsx`) | `app/pages/Reports.tsx` (uses `Coverage.tsx`; `KpiSummary` from `pages/Kpis.tsx` in report documents) | `assurance/reports.controller.ts`, `kpis.ts`, `kpis.controller.ts` |
| `/settings/playbooks` (Settings › Automatic investigations; `/playbooks` redirects) | `app/pages/Automation.tsx` (`PlaybooksPage`); findings on a problem: `app/pages/InvestigationDetail.tsx`, `app/pages/ProblemPanel.tsx` | `assurance/playbooks.ts`, `runner.ts` (runs them when a problem opens), `work.controller.ts` |
| `/lab` | `Lab.tsx` | `assurance/lab.ts` |
| `/connections`, `/integrations`, `/notifications` | `Setup.tsx` (`Onboarding`, `Integrations`, `Notifications`) | `setup/connections.controller.ts`, `notify.ts` |
| `/connections/manage` | `Connections.tsx` | `setup/connections.controller.ts` |
| `/connections/baselines` | `Baselines.tsx`, `Baseline.tsx`, `LevelEditor.tsx` | `assurance/baseline.ts`, `discovery.ts` |
| `/account`, `/account/mail/callback` | `Admin.tsx` (`Account`), `MailAccounts.tsx` | `account/mail-accounts.controller.ts`, `mail-oauth.ts` |
| `/settings/access` (Integrations & access, links only) | `AccessHub.tsx` | — (each linked page owns its API) |
| `/admin/users`, `/email`, `/audit`, `/platform` | `Admin.tsx` | `admin/users.controller.ts`, `audit.ts`, `platform.controller.ts` |
| `/login...` | `AuthPages.tsx` | `auth/` |
| any other `/:area` | `Pending.tsx` (not found) | — |
| Ctrl+K search | `Palette.tsx` | `assurance/search.controller.ts` |

Routes are declared in `web/src/main.tsx`; the sidebar comes from `web/src/app/nav.ts` (static headings from each
section's `group`, one icon per entry) and is drawn in `web/src/app/AppShell.tsx` (`.ox-nav*` in `app/app.css`).
Diagrams share their link states: `app/delivery-line.tsx` (`Hop`, `HopLegend`) and `topology/Canvas.tsx` (`tp-flow`).

## 3. Features: every file involved

| Feature | Server | Web | Tests / migrations / docs |
|---|---|---|---|
| Check results, status rules | `assurance/checks.ts` (rules), `runner.ts` (runs them), `states.ts`, `assurance.controller.ts` | — | `checks.test.ts`, `states.test.ts`; `docs/ASSURANCE_CHECKS.md` |
| Expected baseline, log-type learning, host profiles | `assurance/baseline.ts`, `discovery.ts` (`learnLogTypes`, `settledLimit`), `host-profile.ts` (pure: OS, address, type, role with reported/inferred), reads in `connectors/splunk-reads.ts` (`PAIR_*`, `readPairVolume`, `readForwarderReports`, `readWindowsOs`); matrix `workspaces.controller.ts`, host detail `charts.controller.ts` (`profile`, `logTypes`) | `Baselines.tsx`, `Baseline.tsx`, `LevelEditor.tsx`, `app/pages/Telemetry.tsx` (`MatrixPage`), `app/pages/SourceDetail.tsx` (`Profile`, `LogTypes`), `app/logtype-words.ts` | `baseline.test.ts`, `logtypes.test.ts`, `host-profile.test.ts`, `workspaces.test.ts`, `web/src/app/logtype-words.test.ts` |
| Splunk reads (SPL), client | `connectors/splunk-reads.ts`, `connectors/splunk.ts`, shared HTTP + failure kinds `connectors/http.ts` | — | `docs/runbooks/splunk-setup.md` |
| Blind spots, data path, splunkd log | `connectors/blindspots.ts`, `assurance/pipeline.ts`, `connectors/splunkd-log.ts`, `assurance/splunkd-patterns.ts` | `SplunkLogs.tsx`, `TelemetryViews.tsx` | `blindspots.test.ts`, `splunkd-patterns.test.ts` |
| Known problems | `assurance/known.ts` | `Known.tsx` | `known.test.ts` |
| Change Management | `assurance/changes.controller.ts`, `change-lifecycle.ts`, `change-evidence.controller.ts`, `change-files.ts`, `change-verify.ts`, `change-channels.controller.ts`, `change-mail.ts` | `Change*.tsx` (7 files) | `change-*.test.ts`; `docs/CHANGE_MANAGEMENT_PLAN.md`, `docs/runbooks/change-approval-email.md` |
| Workflow Studio | `workflows/engine.ts`, `graph.ts`, `registry.ts`, `targets.ts`, `spl.ts` (safe SPL), `expressions.ts`, `parse.ts`, `code.ts` (sandbox), `approvals.ts`, `approvals.controller.ts`, `workflows.controller.ts`, `nodes/` one file per node family (`core.ts`, `loops.ts`, `data.ts`, `code.ts`, `approval.ts`, `opsx.ts`, `splunk.ts`, `aws.ts`, `exec.ts`, `http.ts`; registered in `nodes/index.ts`); process `workflow-runner.ts` | `WorkflowStudio.tsx`, `WorkflowParts.tsx`, `WorkflowActivity.tsx` | `docs/WORKFLOW_STUDIO_DESIGN.md`, `WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md`, ADR-0009 |
| Change recording and Send to manager (final improvements part 1) | `change-recorder.ts` (global interceptor: every POST/PUT/PATCH/DELETE of a signed-in user; uses the handler's own audit entry, else writes a generic one; failures too; `redact()`; `X-OpsX-Change` header), `audit.ts` (returns the id, tells the recorder), `activity/change-history.controller.ts` (summary, managers, evidence preview, share by OpsX/email/Slack, shared inbox/sent), migration `202612311100_change_history_share.sql` (`change_shares`) | `app/send-to-manager.tsx` (`SendToManagerButton`, `sendToManager()`, host sheet, note after each change via `api.ts` `opsx:change`), `app/pages/ChangeHistory.tsx` | `change-recorder.test.ts` |
| Activity Log (unified, append-only, hash-chained) | `activity/ingest.ts` (copies `audit_log`, CloudTrail, AWS resource changes, workflow runs, change checks into `activity_events`; hash chain, `verifyAll`, retention 365 d), `activity/activity.controller.ts` (list, facets, visibility, verify, export, detail + approved-change match), `activity/verify-cli.ts` (`opsxctl activity-verify`); worker job `activity-log`; views recorded in `aws/intel.controller.ts` (`aws.resource_viewed`) | `Activity.tsx` | `ingest.test.ts`; migration `202612051000_activity_log`; `docs/CLOUD_OPERATIONS_PLAN.md`, ADR-0010 |
| AWS Control Center (operations that change AWS, ADR-0010) | `operations/types.ts` (shared types, `Ec2Port`, tiers), `catalog.ts` (registry; routine actions; `riskFor`, `tierActions`, `tierPolicy`, `deployRolePolicies`), `actions-modify.ts` (resize, EBS modify/attach/detach, security-group rules, internet = critical), `actions-recovery.ts` (image, restore test, copies, AMI share), `actions-stack.ts` (CloudFormation change set + execute), `policy.ts` (`decide`), `run.ts` (precheck → execute → verify), `aws-port.ts` (EC2 + CloudFormation; reads with the monitoring role, writes with the change role, session `opsx-op-<n>`), `store.ts`, `operations.controller.ts` (`/api/aws/operations`: catalog, preview, request, approve (+MFA for critical), cancel, policies, pause, change connections per tier, IAM JSON); process `operator.ts` (own container, records restore tests) | `AwsControl.tsx` (`ManagePanel`, generic `RequestDrawer`, `OperationDrawer`, `OperationsView`, `ControlCenterSetup`) | `operations.test.ts`, `phases.test.ts`; migrations `202612061000_operations`, `202612071000_cloud_ops_recovery`; `docs/runbooks/aws-control-center.md` |
| Backup & Recovery, Templates & Migration | `operations/templates.ts` (CloudFormation from a discovered VPC, `diffTemplates`), `planning.ts` (`clonePlan`, DR `readiness`, portability `assess`), `cloud.controller.ts` (`/api/aws/templates`, `/api/aws/recovery`) | `AwsRecovery.tsx` (`BackupRecoveryWorkspace`: protection, restore tests, recovery plans + drills; `TemplatesWorkspace`: templates, clone plans, portability) | `phases.test.ts`; `docs/runbooks/aws-control-center.md` |
| Search studio (Phase 3) | `search-studio/studio.ts` (parameters, macro parse/expand, role limits), `search-studio/runner.ts` (one run on one Splunk), `search-studio/splunk-jobs.ts` (jobs, results, cancel, macros REST), `search-studio/splunk-macro.ts` (macro changes as operations), `search-studio/search-studio.controller.ts` (`/api/splunk/search/*`), `operator.ts` (runs `splunk.macro.*`), migration `202612091000_search_studio.sql` | `app/pages/SearchStudio.tsx` (route `/splunk/search/:view?`), situation "Searches run" in `app/pages/InvestigationDetail.tsx` | `docs/runbooks/search-studio.md`, ADR-0012 |
| Configuration Explorer (Phase 4, read-only) | `splunk-config/protocol.ts` (path rules, reader answer, layers, effective/reported/pending), `splunk-config/channel.ts` (access row, reader connection rule, `runReader`), `splunk-config/config.controller.ts` (`/api/splunk/config/*`), P4.4 editing: `splunk-config/change.ts` (editable paths, lint, diff, chunks, the `splunk.config.apply`/`rollback` operation run + verify), `splunk-config/config-change.controller.ts` (drafts, validate, request, changes, rollback), wired in `operator.ts`, `operations/policy.ts` (`ALWAYS_APPROVE`), `operations/override.ts`; migrations `202612111000_splunk_config.sql`, `202612121000_splunk_config_edit.sql`; on the Splunk server `deploy/splunk-config/{opsx-splunkconf,opsx-splunkconf-apply,splunkconf.py,OpsX-SplunkConfig.ssm.json,OpsX-SplunkConfigApply.ssm.json}` (tests `test-splunkconf.sh`), SSM documents recognised by the Connection Doctor in `execution/ssm-documents.ts` (editing a connection: `setup/connections.controller.ts` `PUT /connections/:id`), bundled by `deploy/splunk-control/bundle.sh` into `operations/splunkctl-bundle.ts`, install command `operations/splunkctl-install.ts` (`config`) | `app/pages/SplunkConfig.tsx` (route `/splunk/config/:view?`), `app/pages/SplunkConfigEdit.tsx` (editor, side-by-side diff, validation, request, Changes view), `app/conf-text.ts` (tokens, outline, diff), operation drawer labels + file diff in `pages/AwsControl.tsx` | `docs/runbooks/splunk-config.md`, ADR-0014 |
| Server files (ADR-0015, read-only, any server) | `server-files/protocol.ts` (paths relative to /, answer decoding), `server-files/channel.ts` (access row, connection rule, `runFs`), `server-files/server-files.controller.ts` (`/api/server-files/*`: targets, access, check, list, file, find, install-command), `server-files/install.ts`; migration `202612131000_server_files.sql`; on the server `deploy/server-files/{opsx-fsread,fsread.py,install.sh,OpsX-FileRead.ssm.json}` (tests `test-fsread.sh`), bundled by `deploy/splunk-control/bundle.sh`; Doctor knows `OpsX-FileRead` (`execution/ssm-documents.ts`) | `app/pages/ServerFiles.tsx` (route `/servers/files/:view?`), the shared explorer `FileExplorer` in `app/pages/SplunkConfig.tsx` (mode `server`), file kinds in `app/conf-text.ts` | `docs/runbooks/server-files.md`, ADR-0015 |
| Image builds | `server/build-image.js` (file by file, no type check, for small servers), `server/Dockerfile`, `web/Dockerfile`, `opsxctl start` | Runbook `small-server.md` | — |
| Add connection (ADR-0018, ADR-0021) | Short command (ADR-0024): `aws-kit.ts` (`shortCommand`, `offlineCommand`, `enrollToken`), `connect-release.ts` (generated), `deploy/connect/publish.py`, public repo `opsx-connect`. Ownership (ADR-0023): `onboarding/owner.ts`, `web/src/app/owner.tsx`. Connections › Manage: `onboarding/environments.ts` (pure `group`), `environments.controller.ts` (`/api/environments`), `web/src/app/pages/Connections.tsx`. Disconnect (ADR-0022): `onboarding/disconnect.ts` (`planOf`, `removePlanned`), page part `web/src/app/disconnect.tsx`. Splunk through SSH: `execution/tunnel.ts` (`via` in `connectors/http.ts`). `deploy/connect/connect.py` (the script) and `bundle.py`, `deploy/splunk-control/splunklink.py`; packed by `deploy/splunk-control/bundle.sh` into `onboarding/connect-bundle.ts`. `onboarding/state.ts` (pure state machine), `steps.ts`, `runner.ts` (lease; called from `operator.ts`), `registry.ts`, `session.ts` (one command: hears from the script, starts and follows the rest), `aws-account.ts`, `servers.ts` (SSM and SSH servers), `aws-kit.ts` (IAM template, the command, the script's report), `splunk-link.ts` (session keys, encrypted answers), `onboarding.controller.ts` (`/api/enrollments/*`); migration `202612201000_enrollments.sql`; view `server_capabilities` (`202612191000`); tests `connect.test.ts` with `test/fixtures/fake-aws.py`; update and repair on a second run: `servers.ts` `knownServers` (put in the command), `session.ts` `widen` (keeps OpsX's SSH key when the line says `sshKept`), `deploy/connect/connect.py` `update_server` / `update_account`, real test `deploy/connect/test-reconnect.sh` | `app/add-connection.tsx` (the button), `app/pages/Connect.tsx` (`/connect`, `/connect/:id`) | `docs/runbooks/connect-environment.md` |
| Cloud selectors and providers (ADR-0020); SIEM adapters (ADR-0019) | `cloud/cloud.controller.ts` (`/api/cloud/*`); `siem/adapters.ts`, `siem/siem.controller.ts` (`/api/siem/connections`) | `app/cloud.tsx` (`CloudBar`, `useCloudAccount`), used in `app/pages/Aws.tsx` | ADRs |
| Customer scope per user | `auth/customer-scope.ts` (`@CustomerScope`, fails closed), checked in `auth/guard.ts`; migration `202612191100_user_customer_scope.sql` | — | `docs/rebuild/PHASE8_ONBOARDING_PLAN.md` §6.5 |
| Application backups to S3 (ADR-0016 amendment 4: discovery, backups straight to S3 with Restic, policies, verification, downloads, retrieval commands, upkeep; OpsX restores nothing) | `recovery/protocol.ts` (answer decoding, paged inventory, `briefOf`), `recovery/channel.ts` (agent row, `runAgent`), `recovery/planner.ts` (pure: inventory + choices → plan; backup types), `recovery/jobs.ts` (sealed signed plans, start, poll, session renewal, resume, finish, retention), `recovery/backup.ts` (repositories, escrow to the recovery keys, writer/reader sessions, verify by read-back, download stream, retrieval command, upkeep: unlock/prune/check/stats, usage), `recovery/s3.ts` (roles, session policies, STS/S3 clients, `sealFor`, Restic runner), `recovery/storage-test.ts` + `recovery/storage.controller.ts` (`/api/recovery/storage`: the bucket, its real test, upkeep), `recovery/exports.controller.ts` (`/api/recovery/{setup,tool,keys,apps,apps/backup,jobs,packages,schedules}`, `downloads/:token`), `recovery/store.ts` (S3 store row, older packages in OpsX's volume), `recovery/tick.ts` (worker: jobs, schedules, upkeep), `recovery/recovery.controller.ts` (servers, inventory, install-command, agent set-up, check, discover), `recovery/install.ts`; migrations `202612171000_recovery_agents.sql`, `202612231000_recovery_packages.sql`, `202612251000_backup_storage.sql`, `202612261000_s3_backups.sql`; agent on servers `deploy/recovery/{opsx-recover,recover.py,install.sh,OpsX-RecoveryExport.ssm.json}` (S3 only: sealed secrets, local credential endpoint, `renew`), `opsx-restore` + `README-RESTORE.md` for older packages only; bucket set-up in the connection command (`deploy/connect/connect.py` storage_plan/apply_storage, `deploy/aws/backup-storage.yaml`; OpsX registers it in `onboarding/session.ts`); Restic and age in `server/Dockerfile`; tests `deploy/recovery/{test-recover.sh,test-s3.sh,test-opsx-flow.sh}`; web `app/pages/RecoveryExport.tsx` (cards, history, keys with `lib/agekey.ts`, storage, policies) | `app/pages/Recovery.tsx` (routes `/recovery`, `/recovery/:id`; nav Infrastructure › Recovery, the one recovery page; `/aws/recovery` redirects here) | `docs/runbooks/recovery.md`, ADR-0016, `docs/rebuild/PHASE6_S3_RESTIC_ASSESSMENT.md` |
| Environment recovery (ADR-0026 + amendments 1–3: one workspace — discover, select, save, schedule, monitor, retrieve) | `recovery/pick.ts` (which backup of each selected item Retrieve fetches), `recovery/obsolete.ts` (repositories no longer used: list, proof, removal), `recovery/retire-exports.ts` (one-time clean-up of the removed Export to S3), migration `202612311000_recovery_phase6_close.sql`, `recovery/workspace.controller.ts` (`/api/recovery/workspace` with activity and exports, `/backup`, `/schedules*`, `/retrieve`, `/servers/:id/paths`; `/api/recovery/storage/repositories/:id/retire` in `storage.controller.ts`), `workspace.ts` (pure: servers + statuses → tree items by category, what isn't an item), `status.ts` (each item's record and one plain status), `retrieval.ts` (pure: retrieval command for Linux/Windows and RETRIEVAL.md), `policies.ts` (pure: selection `expandSelection`/`groupOf`, schedules with time zones, retention that keeps the last usable copy), `resources.ts` (pure: inventory → resources), `signatures.ts`, `policy-run.ts` (schedule runs, queue with `OPSX_BACKUP_CONCURRENCY`, no duplicates, retries), `discovery.ts` (continuous discovery, change log), `self.ts` (OpsX's own backup with ENVIRONMENT.md), `manifest.ts` (pure environment description), `environment.controller.ts` (`/discover`, `/opsx/backup`, `/signatures`); migration `202612281000_recovery_selection.sql` (custom paths, selection scopes); tests `environment.test.ts`; agent 0.7.0 `deploy/recovery/recover.py` (native folder snapshots, SERVER.md, Splunk PG via .pgpass and its own libraries: `lib_env`, `pg_login`) | `app/pages/RecoveryWorkspace.tsx` (Environment tree, actions, tabs); `app/recovery/` (part 3: `types.ts`, `storage-view.tsx` grouped by customer, `schedules.tsx` cards and form, `history.tsx` activity timeline, `settings.tsx` boxes); history/keys/storage/jobs parts in `RecoveryExport.tsx` | `docs/runbooks/recovery.md`, ADR-0026 |
| Links into the explorers (Phase 4 §1/§6) | `splunk-config/config.controller.ts` targets carry `serverId`/`instanceId` | `app/config-hints.ts` (problem kind → configuration to check), `app/pages/ConfigLinks.tsx` (`ConfigToCheck` in `InvestigationDetail.tsx` › Investigate; `ExplorerButtons` in `Splunk.tsx` environment header and `pages/AwsResource360.tsx`) | ADR-0014 §6 |
| Setting meanings, service state, related logs, evidence (Phase 4 rest) | `splunk-config/spec.ts` + `GET /splunk/config/:id/explain`; effective returns `service`; `splunk-config/evidence.ts` + `evidence.controller.ts` (`POST /splunk/config/:id/evidence`, `POST /server-files/:id/evidence`), `situations.controller.ts` returns `evidence`; migration `202612141000_situation_evidence.sql` | `app/pages/SplunkConfigExtras.tsx` (SettingMeaning, KeyWithMeaning, ServiceStrip, RelatedLogs, EvidenceButton), `CustomerPicker` in `SplunkConfig.tsx`, `SavedEvidence` in `ConfigLinks.tsx` (InvestigationDetail › Evidence), `keyAtLine`/`logFilterFor` in `app/conf-text.ts` | ADR-0014 |
| Investigation Related panel, evidence customer/server/log (IA S4) | `assurance/situations.controller.ts` (`GET /situations/:id/related`; evidence lists with server and customer), `splunk-config/evidence.controller.ts` (`log` excerpts, customer/server on save), `splunk-config/log-components.ts`; migration `202612161000_evidence_customer_server.sql` | `RelatedPanel` in `app/pages/ConfigLinks.tsx` (InvestigationDetail: situation Investigate view and alarm page), `RelatedLogs` evidence button in `SplunkConfigExtras.tsx`, customer Evidence in `Customers.tsx` | `docs/rebuild/IA_RESTRUCTURE.md` §6 |
| Splunk service control (Phase 2) | `operations/splunk-control.ts` (wrapper requests, parse, precondition, plan, verdict, run/verify), `operations/splunk-control.controller.ts` (`/api/splunk/control/:id`: summary, status, logs, preview, operations, setup), `operator.ts` (runs `target_kind = 'splunk'`), `operations/policy.ts` (`ALWAYS_APPROVE`), migration `202612081000_splunk_control.sql`, `deploy/splunk-control/*` (wrapper, SSM document, sudoers, wrapper test) | `app/pages/SplunkControl.tsx` (Control view in `app/pages/Splunk.tsx`), operation drawer in `pages/AwsControl.tsx` | `docs/runbooks/splunk-control.md`, ADR-0011 |
| Servers & remote commands | `execution/access.ts`, `inventory.ts`, `servers.controller.ts`, `commands.ts` (allow-list), `rules.controller.ts`, `adapters.ts` (SSH / SSM), `run.ts`, `http-api.ts`, `integrations.ts`, `api.ts`, `packages.controller.ts` | `ServersAccess.tsx`, `AllowedCommands.tsx`, `ApiIntegrations.tsx` | `docs/runbooks/remote-commands.md` |
| Topology (Splunk side) | `assurance/topology-model.ts`, `topology.ts`, `topology.controller.ts` | `Topology.tsx`, `topology/` | `topology-model.test.ts` |
| Connections and doctor | `setup/connections.controller.ts` (kinds list `KINDS`), `connectors/` | `Connections.tsx`, `Setup.tsx` | DB enum `connection_kind` (see recipe 5.6) |
| Login (username + password, ADR-0017), first admin, users, audit | `auth/auth.controller.ts`, `auth/guard.ts` (`@Roles`, `@Public`, CSRF header), `auth/session.ts`, `auth/credentials.ts` (the one password check and lock; who may create the first admin), `admin/users.controller.ts`, `security/secretbox.ts` (encrypted secrets), `security/password.ts`, `security/proof-signing.ts`, `audit.ts` | `app/pages/Auth.tsx`, `app/pages/Admin.tsx`, `auth.tsx` | — |
| Personal mailboxes | `account/mail-oauth.ts`, `mail-accounts.controller.ts` | `MailAccounts.tsx` | — |
| Notifications, email only (Slack removed, part 2): alarms and backup notices to SOC leads and admins, `notification_log` | `notify.ts` (`emailLeads`), `setup/connections.controller.ts` (`notify-test`, `notifications/log`) | `202612311300_notification_log.sql` | `notify.test.ts` |
| Background jobs | `worker.ts` (jobs and timing) | — | — |
| Global customer / time controls | — | Part 4: `app/nav.ts` `headerControls` (the explicit list of fleet pages the customer filter applies to; `workspaceCustomer`), `scope.tsx` (applies the same rule to data: `scope` is the page's customer, null where the filter doesn't apply; a customer workspace takes its id from the address), `scope-url.ts` (`fillScope` adds what a page uses and drops what it doesn't), `app/AppShell.tsx` (`ContextBar`: "Back to …" from Link state `from`, and "Showing <customer> · Show all"); `usePageControls` can only switch a control off | `scope-url.test.ts`, `app/header-controls.test.ts` |
| Side panel beside a list or map | `/api/issues/:id` (problem panel) | `app/panel.tsx` (`SidePanel`: non-modal, resizable, `PanelBlock`), `app/pages/ProblemPanel.tsx` (Open alarms, `?open=`) | — |
| AWS inventory (Explore › Inventory) | `/api/aws/inventory` | `app/pages/AwsInventory.tsx` | — |
| AWS Regions map (Accounts & access) | `/api/aws/regions` | `app/pages/AwsRegions.tsx` (geometry from `pages/AwsRegions.tsx`) | — |
| A row of figures | — | `app/page.tsx`: `StatStrip` (plain figures) or `KpiStrip` around `Kpi` (figures with links, state or children); filters with counts: `FilterChips` | — |
| Long lists: sort, paging, copy ID | — | `app/table.tsx` (`useTable`, `SortHead`, `Pager`, `CopyId`, `localZone`; rules in `app/table-logic.ts`, tested) | — |
| Open-problem counts (one definition) | `/api/situations`, `/api/issues`; counts only: `/api/problems/summary`, `/api/portfolio` `problems`, `/api/overview` `counts.open_problems` | `app/problems.ts` (rules, tested), `app/problems-context.tsx` (`useProblems`: sidebar, header picker, customer cards, Command Center, Open alarms); old pages and palette via `openOf()` in `portfolio.tsx` | `assurance/problems.ts` (same rules in SQL, `summarize` tested) |
| App core | `main.ts` (controllers), `config.ts` (env), `db.ts` (`query`, `one`, `tx`), `validate.ts` (body checks), `migrate.ts` | `main.tsx` (routes), `Shell.tsx` (menu), `api.ts`, `auth.tsx`, `scope.tsx` (customer scope), `portfolio.tsx` (customers, shared), `Palette.tsx` (Ctrl+K) | — |
| Design system | — | **canonical** (docs/REDESIGN_PLAN.md §11): tokens in `styles.css` `:root` (incl. `--fs-*`, `--sp-*`), `console/ops.tsx` + `ops.css` (`PathDiagram`, `RelationCanvas`, `SpendBars`, `Meter`, `Breakdown`, `Timeline`, `StateText`, `Section`, `Queue`, `Fold`, `Chip`, `Summary`, `Figures`), `console/ds.tsx`, `console/TimeChart.tsx`; retiring: `console/deck.tsx`, `console/ui.tsx`, `ui.tsx` `PageHead`/`Kpi`. Also `console/ds.tsx` (table, drawer, tabs, disclosure), `console/deck.tsx` (cards, tags, meters, charts), `console/ui.tsx`, `console/TimeChart.tsx`, `meaning.ts`, `kit.tsx`, `ui.tsx`, `styles.css` (colour tokens), `console/console.css` | `docs/UI_GUIDE.md` |

## 4. AWS Operations (largest module)

| Part | Server (`server/src/aws/`) | Web (`web/src/pages/`) |
|---|---|---|
| Credentials, errors | `client.ts` (`sdkConfig`, `classify`, `fixFor`; `HTTP` with `throwOnRequestTimeout`), `denial.ts` (`denialCause`: SCP / explicit deny / boundary / session / resource / missing IAM allow / not enabled / unknown, from AWS's own wording) | `AwsDiscovery.tsx` (`MissingPermissions`: refusals grouped by cause; IAM advice only where IAM is the fix) |
| Accounts, Region scope, 5-min status / metrics | `inventory.ts` (`accounts`, `scopeRegions`, `readStatusAndMetrics`) | `AwsOperations.tsx` (Accounts view) |
| Collectors (one module per service family) | `collectors/types.ts`, `ec2.ts`, `network.ts`, `services.ts` (ELB, ASG, RDS, Lambda, S3, Resource Explorer + its skip list `MODELLED`), `security.ts` (IAM, findings, trails, Config, KMS, WAF, S3 settings), registry `collectors/index.ts` (+ `BASE_ACTIONS`) | — |
| Discovery engine (store, diff, links, coverage) | `discovery.ts` | — |
| Scheduler (collector process) | `scheduler.ts`, process `../aws-collector.ts` | — |
| IAM policy generator | `policy.ts` | `AwsDiscovery.tsx` (`PolicyView`) |
| Doctor | `doctor.ts` | `AwsOperations.tsx` |
| Command Center (redesign benchmark: computed summary, figures, one queue item per root cause) | `command-center.ts` (pure builder, `portLabel`), `intel.controller.ts` (`commandCenter`, reuses `overview`) | `AwsCommandCenter.tsx` |
| Resource 360° workspace (one page: health, exposure, backups, cost, dependencies, changes, operate; old 9 views in a details fold) | `intel.controller.ts` (`resource360`, incl. volume `backup` state), `resource360.ts` (builder, `dependencyOf`, `opsxMatches`) | `AwsResourceWorkspace.tsx` (`ResourceWorkspace`, `InstanceHealth`, `DependencyHub`, `OperateList`), `AwsResource360.tsx` (`Src` chip, detail views) |
| CloudWatch alarms, AWS Health events | `collectors/monitoring.ts` (`alarms`, `healthEvents`) | `AwsOperations.tsx` (`AlarmsView`) |
| Customer tag rules (resource → customer), Organizations suggestions | `tag-rules.ts` (`customerFor`), `tag-rules.controller.ts`, `collectors/org.ts`, used in `aws-checks.ts` and `intel.controller.ts` | `AwsAccountsExtra.tsx` (`TagRulesCard`, `OrgSuggestions`), `AwsOperations.tsx` (`AwsCustomerNote` on the customer page) |
| AWS Config history (on demand) | `config-history.ts`, `intel.controller.ts` (`resource360/:rowId/config-history`) | `AwsResource360.tsx` (`ConfigHistory`) |
| AWS workflow nodes | `workflows/nodes/aws.ts` (`aws.cloudwatch`, `aws.instance_status`, `aws.resources`, `aws.changes`) | Workflow Studio |
| Regions map (Global Accounts & Regions) | `intel.controller.ts` (`regions`) | `AwsRegions.tsx` (map, Region panel), `awsRegions.ts` (Region locations), `AwsOperations.tsx` (`GlobalWorkspace`) |
| Coverage, Resource Explorer, resource drawer, type labels | `aws.controller.ts` (`coverage`, `inventory`) | `AwsDiscovery.tsx` (`TYPE_LABEL`, `CoveragePanel`, `MissingPermissions`, `ReadGaps` (unread notice reused by other pages), `ResourceExplorerView`, `ResourceDrawer`) |
| Architecture diagram | `topology.ts` (builder), `aws.controller.ts` (`topology`, `topology/layout`) | `AwsTopology.tsx`, `awsLayout.ts` (layout + `ICON` map; test `awsLayout.test.ts`), `web/public/aws-icons/` |
| Changes & CloudTrail | `cloudtrail.ts`, `aws.controller.ts` (`changes`) | `AwsChanges.tsx` (timeline) |
| Activity & Investigations (issues ↔ AWS evidence, what's different since) | `investigate.ts` (`correlateIssues`, `compareSince`), `intel.controller.ts` (`correlations`, `compare`) | `AwsInvestigate.tsx` (`ActivityWorkspace`) |
| Cost & Optimization | `billing.ts` (reads, `COST_METRICS`, Phase 5 parts `history` / `allocation` / `credits`, `DAILY_PART_HOURS`), `billing.controller.ts` (`/cost`, Phase 5 `/finance`), `cost-analysis.ts` (`reconcile`, `explainIncreases`, `CE_SERVICE`), `finance.ts` (Phase 5 model: `history`, `budgetsView`, `creditsView`, `thisMonth` payable range, `allocate`, `freshness`), `credits.ts` (`GetCredits` parsing; SDK loaded only when installed), `tag-rules.ts` (`allocationKey`) | `app/pages/AwsCost.tsx` (Phase 5 page: Overview, Trends, Breakdown, Customers, Savings, Data); `pages/AwsCost.tsx` (old page; its `Breakdown`, `Increases`, `Reconcile`, `ConnectionCard`, `NewBilling`, `PolicyCard` are reused) |
| Security & IAM | `exposure.ts` (indicators), `security-changes.ts` (changes + impact, network access), `aws.controller.ts` (`security`) | `AwsSecurity.tsx` (`NetworkAccess`, `SecurityChanges`) |
| EC2 / EBS views (4a), workspace tabs | `reads.ts` | `AwsOperations.tsx` (`AWS_TABS`, `MOVED` redirects, `ResourcesWorkspace`, `ComputeView`, `StorageView`, `InstanceCharts`) |
| Stage C services (ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront, API Gateway) | `collectors/apps.ts` | labels in `AwsDiscovery.tsx` (`TYPE_LABEL`) |
| AWS conditions → OpsX issues (worker job `aws-checks`) | `aws-checks.ts` (`awsIssues` rules, `runAwsChecks`), uses `assurance/runner.ts` `trackIssue` | Issues page (area "AWS Operations") |
| AWS report | `assurance/reports.controller.ts` (`aws`) | `Reports.tsx` (`AwsDoc`) |
| CLI check | `selftest.ts` (`opsxctl aws-check`) | — |
| Styles | — | `aws.css` |

Migrations: `202611121000_aws_inventory`, `…281000_aws_discovery`, `…291000_aws_topology_layouts`,
`…301000_aws_cloudtrail`, `202612011000_aws_billing`, `202612021000_aws_cost_detail`, `202612031000_change_targets_aws`, `202612041000_aws_customer_tag_rules`. Docs: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md`,
`docs/runbooks/aws-account-intelligence.md`, notes `docs/progress/2026-11-1*-aws-*.md`.

## 5. Recipes (small steps, exact files)

### 5.1 Add an AWS service (new collector)
1. `aws/collectors/<family>.ts`: one `AwsCollector` (id, types, actions (Describe/List/Get only), scope, interval,
   `probe`, `collect` returning rows + links with evidence). Never store secrets or data values.
2. Register it in `aws/collectors/index.ts`.
3. If Resource Explorer also sees that type: add it to `MODELLED` in `collectors/services.ts`.
4. Web label: `TYPE_LABEL` in `pages/AwsDiscovery.tsx`; diagram icon: `ICON` in `pages/awsLayout.ts` + SVG in
   `web/public/aws-icons/` (official package only); placement in `aws/topology.ts` only if it belongs on the diagram.
5. CloudTrail mapping: `BY_NAME` / `BY_ID` in `aws/cloudtrail.ts`.
6. Test with a fake client in `aws/discovery.test.ts` (the registry test checks actions are read-only).
7. The policy, doctor and coverage pick it up automatically.
Skills: `opsx-connector`, `anti-hallucination` (check the SDK types in `node_modules/@aws-sdk/client-*/dist-types`).

### 5.2 Add or change an assurance check
1. Rule in `assurance/checks.ts` (pure) + test in `checks.test.ts`. 2. Run order in `runner.ts` if new.
3. Meaning in `docs/ASSURANCE_CHECKS.md`. Skill: `opsx-assurance-check`.

### 5.3 Add an API route
1. Method on the owning controller (or a new `*.controller.ts`, then add it to `main.ts`).
2. `@Roles(...)` for writes; validate input with `validate.ts`; audit writes with `audit.ts`.
3. Smoke check in `deploy/smoke-test.sh`. Skill: `code-patterns` only if no repo pattern fits.

### 5.4 Add a page or a tab
1. V3: page in `web/src/app/pages/`, route in `main.tsx`, and its place in `web/src/app/nav.ts`: a sidebar item, or a
   `views` entry of the item it belongs to (the tab row is drawn by `ViewTabs`; never a tab list in the page). An object
   page names itself in the breadcrumb with `useCrumb(name)` (`app/crumbs.tsx`). An old address goes in `REDIRECTS`.
   Update `docs/rebuild/NAVIGATION_MAP.md`; `nav.test.ts` fails on a page without a home or a tab that repeats the
   sidebar. (Old pages: `web/src/pages/`, `Shell.tsx`.)
2. Build from `console/ds.tsx` / `console/deck.tsx`; states: empty, loading, error, stale, not connected.
3. One question per page (`docs/UI_GUIDE.md`, `docs/INFORMATION_ARCHITECTURE.md`). Skill: `opsx-ui-page`, then
   `break-ui` once the page exists.

### 5.5 Database change
New file `server/migrations/<latest + 1>_name.sql` (never edit an applied one). Skill: `opsx-migration`.

### 5.6 New connection kind
1. Migration: `ALTER TYPE connection_kind ADD VALUE IF NOT EXISTS '<kind>';` (it is a Postgres enum: forgetting it
   gives a 500 on insert). 2. `KINDS` in `setup/connections.controller.ts` if people create it there.
3. Label in `web/src/pages/Connections.tsx`.

### 5.7 New Workflow Studio node
1. Node in the right `workflows/nodes/<family>.ts` (implements `NodeType` from `workflows/types.ts`).
2. Register in `workflows/nodes/index.ts`. 3. Class per ADR-0009 (`change` is not allowed).

### 5.7b New Control Center action
1. Entry in the right `operations/actions-*.ts` (or `catalog.ts` for routine), with `fields` for its inputs (inputs, precondition, plan, execute, verify; `retrySafe` only if a
   second call can't do more than the first). 2. The port method in `types.ts` `Ec2Port` + `aws-port.ts` (check the
   SDK input type). 3. Label in `AwsControl.tsx` `ACTION_WORD` (inputs are drawn from `fields`). 4. Test with the fake port in
   `operations.test.ts`. The change-role policy picks it up from `tierActions`. Security review before push.

### 5.8 Background job
Add it to the jobs list in `worker.ts` with `due(name, interval)`. AWS work goes in `aws/scheduler.ts`, never the
worker.

### 5.9 After every change
1. `cd server && npm run build && npm test`; `cd web && npm run build`.
2. One `deploy/smoke-test.sh` at the end of a milestone.
3. Definition of done: tests and builds pass; new pages have empty / loading / error / stale / not-connected states;
   security review for auth, secrets, connectors or commands.
4. Docs: one row at the top of `docs/progress/HISTORY.md` (Done), open items in `docs/ROADMAP.md` §5, this map if
   files moved, the feature's runbook if set-up changed. A progress note only for a large milestone.
5. `ponytail-review` / `code-review` before a push. Push to `main` only on the user's OK.

## 6. Pitfalls already met
- A formatter rewrites files after each write: re-read before an exact-text edit, or edit with `Edit`.
- `connection_kind` is a DB enum (recipe 5.6).
- `timeout` returns 124 even when the process exits cleanly: use `--preserve-status`.
- Test data only on throwaway stacks; headless Chromium runs in a `node:22-alpine` container (`apk add chromium`).

## 7. Keep this map true
```bash
cd "$(git rev-parse --show-toplevel)" && for f in $(git ls-files 'server/src/*.ts' 'web/src/*.ts' 'web/src/*.tsx' | grep -v '\.test\.ts$'); do grep -q "$(basename "$f")" docs/CODE_MAP.md || echo "not in map: $f"; done
```

### Part 3 additions (final improvements, 12 Dec)
| Area | Files |
|---|---|
| Workspace kit (Box, Glyph, Pill, Facts, CapacityBar, PartsBar, TwoStacks, Drawer) | `web/src/app/workspace.tsx` |
| AWS account workspace (identity, permission issues, coverage by category × Region, Regions, collectors, ownership, management; drawers via `?panel=`) | `web/src/app/aws/account-workspace.tsx`, pure causes `account-coverage.ts` (+ test) |
| AWS resource details (signals, needs attention in four layers, storage allocated vs measured, health, identity, OpsX, configuration, AWS record drawer) | `web/src/app/aws/resource-boxes.tsx`, `app/pages/AwsResource.tsx`; filesystem use from the recovery agent in `server/src/aws/intel.controller.ts` (`filesystems`) |
| UI fixtures for a throwaway stack (AWS account, recovery, many customers) | `deploy/test-ui-fixtures.sh`, `test/fixtures/ui/` |

### Part 4 additions (navigation and ownership, 12 Dec)
| Area | Files |
|---|---|
| Sidebar: Services section (Splunk, Servers, Telemetry), Playbooks and Automation access in Settings, redirects | `web/src/app/nav.ts` (+ `nav.test.ts`); the map and its reasons: `docs/rebuild/NAVIGATION_MAP.md` §0 |
| One workspace per Splunk and per server (no embedded copies in the customer), identity line, Back to | `app/pages/Splunk.tsx`, `app/pages/ServerWorkspace.tsx` (`ownerOf`, `CustomerServers`), `app/pages/Customers.tsx` (`CustomerEnvironment` forwards old `?splunk=`/`?server=`), `app/page.tsx` (`PageHeader identity`), `app/AppShell.tsx` (`ContextBar`) |
| AWS ownership from evidence (dedicated / shared / internal account; tag rule, registered server, dedicated account; else unassigned) | migration `server/migrations/202612311400_aws_account_ownership.sql` (view `aws_account_owners`), `server/src/aws/tag-rules.ts` (`resourceOwner`, tested), `aws/intel.controller.ts`, `aws/aws.controller.ts` (`PATCH accounts/:id/ownership`), `web/src/app/aws/account-workspace.tsx` (`Ownership`) |

### Part 6 additions (motion, one selected look, reports from any page, 12 Dec)
| Area | Files |
|---|---|
| Reports and exports: use, coverage, how to add to a page | `docs/runbooks/reports.md`; `web/src/app/report/*`; `server/src/assurance/report-clean.ts` (+ test), `report-documents.controller.ts`; migration `202612311500_report_documents.sql` |
| Report button, Ctrl+P, preview | `app/report/generate.tsx` (`PageReport`, `ReportHost`, `ReportButton`, `openReport`), mounted in `app/AppShell.tsx` |
| Sending a report to a manager | `app/send-to-manager.tsx` (`reportId`), `server/src/activity/change-history.controller.ts` (kind `report`) |
| Motion system | `app/motion.ts` (`useRouteMotion`, `useIndicators`, `rememberRow`, `useLive`), `app/app.css` |
| Selected look | `app/app.css` (`--nav-active-*`, `.ox-tabs/.ox-tab`, `.ox-segs/.ox-seg`, `.ox-chip`), `app/page.tsx` (`LinkTabs`, `FilterChips`) |
| Fixtures | `test/fixtures/ui/seed-ui-telemetry.sql` (wide matrix), `seed-ui-cost.sql` (AWS cost) |

### Part 5 additions (Customers as the portfolio workspace, 12 Dec)
| Area | Files |
|---|---|
| Structure, drill-downs and why | `docs/rebuild/NAVIGATION_MAP.md` §00; `web/src/app/nav.ts` (`tabRow`, `crumbsFor` trails), `app/crumbs.tsx` |
| A customer's server or Splunk inside the customer | route `/customers/:id/environment/:kind/:rid` → `app/pages/Customers.tsx` (`CustomerEnvironment`), `ServerWorkspace.tsx` (`ServerWorkspace`), `Splunk.tsx` (`SplunkWorkspace`); addresses `app/resource-links.ts` |
| A customer named on a summary, linked to its section | `app/customer-name.tsx` (`CustomerName`) |
| Ingestion status in the summary | `app/ingestion-status.ts` (+ test), `app/pages/Ingestion.tsx` (`IngestionPage`) |
| Selected-tab look | `app/app.css` (`--nav-active-*`, `.ox-tab`, `.ox-seg`), `app/page.tsx` (`LinkTabs`) |
| Allowance fixture | `test/fixtures/ui/seed-ui-allowances.sql` |
