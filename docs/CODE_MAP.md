# Code map

Which files belong to a task, and the steps for common changes. **Read this before searching the repository.**

## Find anything

1. **From an address** to the page: [route reference](frontend/route-reference.md).
2. **From the page** to the API: the header comment of the page file names it. *Used by* in the [API reference](api/reference.md) goes the other way.
3. **From an API path** to the handler: the [API reference](api/reference.md) links the line.
4. **From a table** to the code that writes it: the [schema reference](database/schema-reference.md).
5. **Any file** and what it is for: [backend](backend/module-reference.md), [frontend](frontend/component-reference.md).

## Task to files

| Task | Server | Web | Read |
|---|---|---|---|
| A check, threshold or status | `assurance/checks.ts`, `baseline.ts`, `runner.ts` | — | [Engineering logic](engineering/README.md) |
| Grouping, probable cause | `assurance/situations.ts`, `correlate.ts`, `known.ts` | `app/pages/Investigations.tsx`, `InvestigationDetail.tsx` | same |
| Automatic investigation | `assurance/playbooks.ts`, `pipeline.ts`, `investigate.ts` | `app/pages/ProblemPanel.tsx` | same |
| Telemetry pages | `assurance/workspaces.controller.ts`, `charts.controller.ts`, `volume-hours.ts` | `app/pages/Telemetry.tsx`, `TelemetrySources.tsx`, `SourceDetail.tsx`, `app/matrix.tsx` | same |
| Delivery check | `assurance/delivery.ts`, `delivery.controller.ts` | `app/pages/Delivery.tsx` | same |
| Ingestion, allowance | `assurance/customer-ingestion.controller.ts`, `customer-usage.ts` | `app/pages/Ingestion.tsx`, `CustomerAllowance.tsx` | [ADR-0025](decisions/ADR-0025-customer-allowance.md) |
| A Splunk read | `connectors/splunk-reads.ts`, `splunk.ts` | — | [Splunk](integrations/splunk.md) |
| Search Studio | `search-studio/*` | `app/pages/SearchStudio.tsx` | same |
| Splunk configuration | `splunk-config/*`, `deploy/splunk-config` | `app/pages/SplunkConfig*.tsx`, `app/conf-text.ts` | same |
| Splunk service | `operations/splunk-control*.ts`, `deploy/splunk-control` | `app/pages/SplunkControl.tsx` | [Operations](automation/operations.md) |
| Server files | `server-files/*`, `deploy/server-files` | `app/pages/ServerFiles.tsx` | [SSH and SSM](integrations/ssh-and-ssm.md) |
| Diagnostic commands | `execution/*`, `onboarding/servers.ts` (`verifyCommands`), `deploy/diagnostics` | `app/pages/ServersAccess.tsx` | [Guide](operations/remote-commands.md) |
| Server status: power, connection | `execution/status.ts` | `app/pages/ServerWorkspace.tsx` | [Engineering logic](engineering/README.md#10-servers-and-infrastructure) |
| AWS management roles | `operations/manage.ts`, `onboarding/aws-kit.ts` (`manageTemplate`, `manageCommand`) | `app/aws/enable-management.tsx` | [AWS Control Center](operations/aws-control-center.md) |
| AWS read | `aws/collectors/*`, `discovery.ts`, `scheduler.ts` | `app/pages/Aws*.tsx`, `app/aws/*` | [AWS](integrations/aws.md) |
| AWS security, cost | `aws/exposure.ts`, `finding-guide.ts`; `billing.ts`, `finance.ts` | `app/aws/findings.tsx`, `app/pages/AwsCost.tsx` | same |
| An action that changes something | `operations/catalog.ts`, `actions-*.ts`, `policy.ts`, `run.ts` | `pages/AwsControl.tsx` | [Operations](automation/operations.md) |
| Change requests | `assurance/change*.ts` | `pages/Change*.tsx`, `app/pages/Operations.tsx` | [Change requests](automation/change-management.md) |
| Change history, audit, send to manager | `request-context.ts`, `change-recorder.ts`, `audit.ts`, `activity/*` | `app/pages/ChangeHistory.tsx`, `app/send-to-manager.tsx` | [Audit](security/audit.md), [change history](automation/change-tracking.md) |
| Workflows | `workflows/*`, `execution/*` | `pages/WorkflowStudio.tsx`, `WorkflowParts.tsx`, `app/pages/Workflows.tsx` | [Workflow Studio](automation/workflow-studio.md) |
| Add connection | `onboarding/*`, `deploy/connect` | `app/pages/Connect.tsx`, `Connections.tsx` | [Connect](operations/connect-environment.md) |
| Backups | `recovery/*`, `deploy/recovery` | `app/pages/Recovery*.tsx`, `app/recovery/*` | [Recovery](recovery/README.md) |
| Reports | `assurance/report-clean.ts`, `report-documents.controller.ts`, `reports.controller.ts` | `app/report/*`, `app/report-docs.tsx` | [Reports](operations/reports.md) |
| Maps | `assurance/topology*.ts`, `aws/topology.ts` | `topology/*`, `app/pages/Topology.tsx`, `pages/AwsTopology.tsx` | [Engineering logic](engineering/README.md#impact) |
| Sign-in, roles, scope | `auth/*`, `admin/*` | `auth.tsx`, `app/pages/Auth.tsx`, `Admin.tsx` | [Security](security/README.md) |
| Navigation | — | `app/nav.ts`, `main.tsx`, `app/AppShell.tsx` | [Navigation](frontend/navigation.md) |
| Look, motion, states | — | `app/page.tsx`, `app/app.css`, `app/motion.ts` | [Design language](frontend/design-language.md) |
| Installation | `migrate.ts`, `config.ts`, `deploy/docker-compose.yml`, `cli/opsxctl` | — | [Deployment](deployment/README.md) |

Server paths are under `server/src/`, web paths under `web/src/`.

## Recipes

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
Skills: [opsx-connector](development/opsx-connector.md), `anti-hallucination` (check the SDK types in `node_modules/@aws-sdk/client-*/dist-types`).

### 5.2 Add or change an assurance check
1. Rule in `assurance/checks.ts` (pure) + test in `checks.test.ts`. 2. Run order in `runner.ts` if new.
3. Meaning in `docs/engineering/assurance-checks.md`. Skill: [opsx-assurance-check](development/opsx-assurance-check.md).

### 5.3 Add an API route
1. Method on the owning controller (or a new `*.controller.ts`, then add it to `main.ts`).
2. `@Roles(...)` for writes; validate input with `validate.ts`; a write is audited by itself; call `audit()` when you can say it better, then run `node docs/tools/audit.mjs`.
3. Smoke check in `deploy/smoke-test.sh`. Skill: `code-patterns` only if no repo pattern fits.

### 5.4 Add a page or a tab
1. V3: page in `web/src/app/pages/`, route in `main.tsx`, and its place in `web/src/app/nav.ts`: a sidebar item, or a
   `views` entry of the item it belongs to (the tab row is drawn by `ViewTabs`; never a tab list in the page). An object
   page names itself in the breadcrumb with `useCrumb(name)` (`app/crumbs.tsx`). An old address goes in `REDIRECTS`.
   Update `docs/frontend/navigation.md`; `nav.test.ts` fails on a page without a home or a tab that repeats the
   sidebar.
2. Build from the design system (`app/page.tsx`, `app/workspace.tsx`, `app/status.tsx`, `app/table.tsx`); states: empty, loading, error, stale, not connected.
3. One question per page (`docs/frontend/design-language.md`). Skill: [opsx-ui-page](development/opsx-ui-page.md), then
   `break-ui` once the page exists.

### 5.5 Database change
New file `server/migrations/<latest + 1>_name.sql` (never edit an applied one). Skill: [opsx-migration](development/opsx-migration.md).
A table that holds **configuration** gets its `record_change` trigger in the same file and its name in `RECORDED_TABLES`
(`server/src/request-context.ts`); a table of measurements gets a reason in `docs/tools/audit-decisions.json`. `node docs/tools/audit.mjs` checks it.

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
4. Docs: the guide of the area, `CHANGELOG.md`, and the generated references (`docs/tools/README.md`).
5. A review before a push. Push to `main` only on the owner's OK.

## Pitfalls already met
- A formatter rewrites files after each write: re-read before an exact-text edit, or edit with `Edit`.
- `connection_kind` is a DB enum (recipe 5.6).
- `timeout` returns 124 even when the process exits cleanly: use `--preserve-status`.
- Test data only on throwaway stacks; headless Chromium runs in a `node:22-alpine` container (`apk add chromium`).
