# OpsX V3 rebuild: progress

Branch: `rebuild/opsx-v3`, built from `main` `0d33fee`. `main` is untouched and stays the fallback.

The plan, set by the owner on 24 Nov 2026:
- Reshape the whole application, workspace by workspace, on one design system (shadcn/ui), one shell and one navigation.
- Old OpsX is the functional baseline: no capability is lost (`FEATURE_PARITY.md`).
- The prototype (`prototype/`) is the visual reference.

How it is built, so any developer can continue:
- **Shared code:**
  - `web/src/app/`: the shell (`AppShell.tsx`), the navigation model (`nav.ts`, every route has one home), status (`status.tsx`) and page building blocks (`page.tsx`).
  - `web/src/components/ui/`: shadcn/ui components.
- **Rebuilt pages** live in `web/src/app/pages/`.
- **Old pages** keep working inside the new shell until they are rebuilt. Their breadcrumb and tabs show in the shell's second row (`#topbar-slot`).
- **CSS:**
  - The old stylesheets are wrapped in `@layer legacy` (lowest priority), so new components always win.
  - Tailwind only scans the new code, so no utility can change an old page.
  - The scoped reset applies to `.v3` surfaces and shadcn pop-ups, and never to old pages.
  - Inside a new page, wrap any old component in `class="legacy"`.
- **Each rebuilt page:**
  - wraps itself in `V3Page`;
  - answers one question in its `PageHeader`;
  - handles loading, empty, error and denied (`LoadingBlock`, `EmptyNote`, `ErrorBlock`);
  - shows a missing value as "—" with a reason, never 0.
- **Comparison:** the old page stays reachable for side-by-side checks: `/classic/overview` for the Command Center.
- **Before every push that touches `web/`, run `web/scripts/clean-build.sh`.** It builds a copy of `web/` alone, exactly as the server's Docker build does.
  - On 25 Nov the server build failed while the local one passed: `nav.test.ts` imported `vitest`, which resolved through a stray `node_modules` one folder above `web/`.
  - Web tests never import `vitest`. They declare the globals they use, as `facts.test.ts` does.
- **Browser checks on real lab data, read only:**
  - Run `web/scripts/readonly-proxy.ps1` on the Windows PC with the Termius tunnel to the server on `localhost:15180`.
  - Open `http://localhost:5190` after `cd web && npm run build`.
  - The proxy serves the new build and passes **GET only** to the server; every other method gets 405.

## Milestones

| # | Workspace | Status | Notes |
|---|---|---|---|
| 1 | Shell, navigation, design system, Command Center | **Locally Verified**, 24 Nov | See below |
| 2a | Customers list and Customer 360° (frame, Overview and Setup tabs) | **Locally Verified**, 24 Nov | See below |
| 2b | Telemetry frame + Matrix, History, Volume & quality, Blind spots | **Locally Verified**, 24 Nov | See below |
| 2c | Telemetry Sources (main list, decisions, cards, table, expected log types, gaps) | **Locally Verified**, 24 Nov | See below |
| 2d | Source detail page and the limit (level/role) editor | **Locally Verified**, 25 Nov | See below |
| 2e | Ingestion overview, allowance analysis, capacity warnings, Customer 360° ingestion tab | **Locally Verified**, 25 Nov | See below |
| 2f | Ingestion customer detail (`/ingestion/detail`), allowance editor, Baselines, Customer 360° baseline | **Locally Verified**, 25 Nov | See below |
| A | Automation and Operations get their own workspaces; Command Center shows automation status | **Locally Verified**, 25 Nov | See "Automation and operations" below. **Owner clarified (25 Nov):** "automation" meant UI motion and interactive visuals, not workflow automation. Milestones 3–6 below still carry the workflow wording until the owner confirms the plan for 3. |
| M | Interaction and motion: shared motion tokens, page/tab transitions, hover and press feedback, chart tooltips, linked hover on the Command Center, interactive topology (hover card, lit path, smooth zoom), AWS diagram hover | **Locally Verified**, 25 Nov | See "Interaction and motion" below; the patterns apply to every later milestone |
| 3a–b | Investigations: open alarms, situations & maintenance, situation detail, alarm (Why) page | **Locally Verified**, 25 Nov | Plain rebuild (owner, 25 Nov), no new workflow actions. See below |
| 3c | Investigations: delivery check (`/telemetry/delivery`) | **Locally Verified**, 25 Nov | See below |
| 4a-1 | Splunk: environments, environment detail (overview, performance, health), Customer 360° Splunk tab | **Locally Verified**, 25 Nov | See below |
| 4a-2 | Splunk: server performance list, diagnostics (splunkd.log), scheduled searches, forwarders | **Locally Verified**, 25 Nov | See below |
| 4b | Topology: the views in the V3 frame (fleet, architecture, flow, impact, dependencies) | **Locally Verified**, 25 Nov | See below |
| 4c | AWS: command center and explore (compute, storage, alarms rebuilt; inventory, map, changes embedded) | **Locally Verified**, 25 Nov | See below |
| 4c-2 | AWS: explore inventory, map toolbar and changes rebuilt | Planned | The existing views inside the V3 frame today |
| 4d | AWS: Resource 360° (V3 frame; workspace and evidence panels embedded) and investigation (rebuilt) | **Locally Verified**, 25 Nov | See below |
| 4d-2 | AWS: Resource 360° workspace and evidence panels rebuilt inside | Planned | They carry the AWS operation flows |
| 4e | AWS: security (V3 shell), cost, accounts & regions, recovery, operations in the V3 AWS frame | **Locally Verified**, 25 Nov | See below |
| 4e-2 | AWS: cost, accounts & regions, recovery and operations content rebuilt inside | Planned | The existing views inside the V3 frame today |
| 4 | **Automation Studio:** the visual builder (nodes, triggers, conditions, branches), templates, versions, dry run and target preview, runs with logs, errors, retries and approvals, playbooks, plus servers, commands and API integrations | Planned | Rebuild of Workflow Studio: about 2,700 UI lines, plus the engine |
| 6a | Automation Studio: allowed commands, API integrations, playbooks | **Locally Verified**, 25 Nov | `app/pages/Automation.tsx`; plain rebuild, same API calls; old at `/classic/workflows/commands`, `/classic/workflows/integrations`, `/classic/playbooks` |
| 6b | Automation Studio: runs & approvals, servers & access (server detail, add servers, add binding as side sheets) | **Locally Verified**, 25 Nov | `app/pages/Automation.tsx`, `app/pages/ServersAccess.tsx`; same API calls and role checks; old at `/classic/workflows/activity`, `/classic/workflows/servers` |
| 6c | Automation Studio: workflows list (rebuilt) and the visual editor in the V3 frame | **Locally Verified**, 25 Nov | `app/pages/Workflows.tsx`; the canvas, inspector and run panels are the existing editor, embedded; old at `/classic/workflows`, `/classic/workflows/:id` |
| 6c-2 | Automation Studio: visual editor (canvas, inspector, runs, run dialog) rebuilt inside | Planned | About 1,100 lines plus `WorkflowParts.tsx` |
| 5a | Operations: change requests, scheduled changes, change history, activity log | **Locally Verified**, 25 Nov | See below. Plain rebuild, no new features |
| 5b | Operations: change detail, new / edit form, decide page in the V3 Operations frame | **Locally Verified**, 25 Nov | Content still the existing pages |
| 5b-2 | Operations: change detail, form and decide content rebuilt inside | Planned | About 2,800 lines |
| D | Temporary sign-in switch for development (`OPSX_DEV_AUTO_LOGIN`) | Built, 25 Nov | Owner's request; OPEN_ISSUES R14 says how to remove it |
| 6 | Infrastructure & Cloud: Splunk, AWS, topology, Resource 360°. Actions go only through the operation engine (preview → approval → precheck → sent once → read-back) | Planned | |
| 7 | Backup & Recovery | Frame done (4e), content Planned | `/aws/recovery` opens in the V3 frame; protection, restore tests, plans and drills inside are the existing views (≈800 lines, with drill and plan writes) |
| 8 | Reports & Evidence: reports catalog and builder, KPIs | **Locally Verified**, 25 Nov | `app/pages/Reports.tsx`, `app/pages/Kpis.tsx`; the print-ready report documents are embedded as they are; old at `/classic/reports...` |
| 9a | Administration: users & roles, audit log, platform health, my account, email sign-in; What changed | **Locally Verified**, 25 Nov | `app/pages/Admin.tsx`, `app/pages/WhatChanged.tsx`; old at `/classic/admin/...`, `/classic/account`, `/classic/issues/changed` |
| 9b | Administration: connections (onboarding & doctor, connections, notifications, integrations), lab & scenarios | **Locally Verified**, 25 Nov | `app/pages/Connections.tsx`, `app/pages/Lab.tsx`; the add-connection form (secrets) is the existing one, embedded; the integration catalog now follows the connection types OpsX has (AWS, email, HTTP, SSH/SSM and the AWS operator role were listed as planned or locked); old at `/classic/connections...`, `/classic/lab` |
| 9c | Sign-in screens: sign in, first admin, MFA code, MFA set-up, change password; My account's password form | **Locally Verified**, 25 Nov | `app/pages/Auth.tsx`; same API calls; no classic route (they show before sign-in); the old `pages/AuthPages.tsx` stays for the old account page. Checked signed out through a second test proxy with no API; the forms were not submitted |
| 10 | Remove the old shell, old building blocks and `/classic/*` | After 2–9 are accepted | Owner's OK before deleting |
| P0 | UX plan P0, numbers you can trust: one definition of "open problem", explicit scope (customer's own vs shared), AWS counted once as AWS conditions, Telemetry headline agrees with the customer's state | **Locally Verified**, 25 Nov, Dev 2 | See "P0 · Numbers you can trust" below; browser-checked on real lab data |
| P1a | UX plan P1, first step (no decision needed): customer and time window in the address, so Back/Forward, reload and shared links keep them | **Locally Verified**, 25 Nov, Dev 2 | See "P1a · Customer and time window in the address" below; browser-checked on real data |
| P2a | Long lists: shared sort, paging and copy-ID building block; Audit log and What changed page at 50 with sortable columns and a time-zone note | **Locally Verified**, 25 Nov, Dev 2 | See "P2a · Long lists" below; browser-checked on real data |
| I1 | Context-aware investigation, first step: a problem opens in a resizable side panel beside the Open alarms queue | **Locally Verified**, 25 Nov, Dev 2 | See "I1 · Problem side panel" below; browser-checked on real data |
| R1 | Redesign (owner's direction, 25 Nov): new 10-section navigation (no tab row repeats the sidebar; single-entry sections are links); dense Problems queue; `StatStrip` instead of figure-card grids (Problems, Home); Home customer tiles with 14-day strip; dark-mode fixes (white select borders, dd indents); no "Nothing open" while loading | **Locally Verified**, 25 Nov, Dev 2 | Browser-checked on real data. Later: compact `Kpi` everywhere, Telemetry chips, customers table by default; **elkjs 0.12.1** (owner's OK, EPL-2.0, unmodified) lays out Fleet, Architecture and Telemetry flow (`web/src/topology/elk.ts`, saved positions still win). Then: AWS map controls compact (Layers menu), AWS one tab row + pill views (`LinkTabs variant="pills"`), one-line read-gaps notice, `FilterChips` on Automation, tables don't break short values. Then: Reports as one grouped list; change page in two columns (layout only, writes unchanged: server test needed); customer page = Overview + Setup with section links ("Alarms recovered" relabelled); `.kv` pairs side by side; old workspaces lose their double page margin. Next: Resource 360° actions beside the map, Splunk environment detail |
| P2b | Quiet headers: one-line `PageHeader` (no eyebrow, explanation one line with "More"), all-zero figure rows collapsed to one line | **Locally Verified**, 25 Nov, Dev 2 | See "P2b · Quiet headers" below; browser-checked on real data |
| P3 | **Phase 3, Splunk Search Studio and macros** (ADR-0012): new item Platforms › **Search studio** (`/splunk/search`; views Search · Library · Macros · Runs · Access). Library of OpsX searches with immutable versions, `{{param}}` parameters (text quoted, token/number/choice validated), approval by a SOC lead who isn't that version's author; only an approved version runs on several Splunks at once; OpsX-only shortcuts labelled as such. Runs: one async Splunk job per target (`search/jobs` normal mode, poll, v2 results, cancel), results separate per Splunk, recorded per run (target, range, version, params, expanded SPL, macros used + hash, commands, state, count, rows kept, duration, error, freshness), 2 at once per Splunk, 120 s, 5,000 rows / 1 MB, 7-day result retention, max 20 open per person, "interrupted" when the API stops. Macros are expanded by OpsX with each target's own definitions (`configs/conf-macros`) then checked by Splunk's parser + read allow-list; eval/disabled/unknown/ambiguous macros refused; heavy commands for SOC leads/admins, 24 h vs 7 d ranges. Per-Splunk run permission (`splunk_search_access.run_roles`, empty by default). Native macro create/change/disable/enable as operations (always approved, read-back verified, pinned state, own namespace only) with a separate encrypted macro-change token (off by default; Splunk requires `admin_all_objects`, owner decision Q10). Situation page lists searches run from it. Migration `202612091000_search_studio.sql` | server tsc clean, **596/596** (35 new: parameters, quoting, macro parsing/expansion, limits, runner with a fake Splunk, macro operations); web tsc clean, 63/63, build ok; migrations on a throwaway Postgres (52 files) + constraint checks | **Implemented**; not run against a real Splunk (owner pulls; Access must allow a role first) |
| P2c | Owner suggestion: make the Splunk-server set-up one pasted command. `deploy/splunk-control/install.sh` (detects Docker container / systemd unit / `/opt/splunk`, installs the wrapper, writes the settings, optional SSH user + forced-command key + visudo-checked sudoers, read-only status + refusal check, prints the instance id and the OpsX steps; idempotent, keeps `.bak` copies, `--uninstall`; never starts or stops Splunk). Control tab › "1. Install on the Splunk server" builds the readable paste command (SSM or SSH key, optional mode/name) from a bundled copy (`server/src/operations/splunkctl-bundle.ts`, regenerated by `bundle.sh`, a test fails when it drifts); `POST /api/splunk/control/install-command` (admin) | server 600/600 (4 new), web 63/63 + build, wrapper 29/29; generated command dry-checked in a scratch folder (files identical, hash check passes, installer not run) | **Implemented**; installer not run on a real server |
| AO | **Admin Override** (owner request, ADR-0013): an admin may authorize their **own** waiting operation when the target environment is permitted (`operation_settings.override_environments`, default lab; staging/test can be added; production impossible by DB check), the risk isn't critical, with explicit confirmation and a reason. Recorded as `decision = 'override'` (never counted as an approval), audit `operation.admin_override`, outcome audit `authorization: admin_override`; checked by the API, the DB trigger and the operator again before acting (environment changed → refused). SOC leads approve others' requests; engineers request; viewers read. UI: operation drawer "Admin Override" card (or why not), "Admin Override allowed in" setting in Accounts & access › Control Center, Splunk Control history label. Search studio: an admin may approve their own library version with an override; such a version runs on several Splunks only in permitted environments. Migration `202612101000_admin_override.sql` | server tsc clean, 606/606 (6 new rule tests); web 63/63 + build; trigger checked on a throwaway Postgres (12 cases: own lab ok; production, unpermitted, critical, engineer, someone else's, normal self-approve, short reason all refused; production can't be permitted) | **Implemented**; not tried on the server |
| P4.1–P4.3 | **Phase 4, Splunk Configuration Explorer, read-only** (ADR-0014). A separate reader on the Splunk server (`deploy/splunk-config/opsx-splunkconf` + `splunkconf.py`, SSM document `OpsX-SplunkConfig` or SSH user `opsx-splunkconf`; installed with `install.sh --config`, also from the one-paste command): runs with Splunk's own Python **as the Splunk user**, allow-listed SPLUNK_HOME locations only, realpath + symlink checks, protected names/folders, text types only, secrets hidden on the server, bounded output fitting SSM. API `/api/splunk/config/*` (targets, access set-up, check, list, file, find, effective = btool --debug + source-file times + REST conf for one stanza + restart messages), every read audited; table `splunk_config_access` (view roles per Splunk, never viewers). Web Platforms › **Configuration**: Explorer (resizable tree with keyboard, Find, tabs, viewer with syntax colours / line numbers / find / wrap / copy / full screen, details: metadata, stanzas, effective settings for the stanza under the cursor, related files + Compare diff), Effective (btool per conf/stanza/app with source layers, pending, Splunk reports), Access (cards, connect form, install command). | reader tests 70/70 (fake SPLUNK_HOME: traversal, links out / into auth, passwords.conf, csv, binary, secrets, big log tail, btool parse, entry-point refusals, never root); live on a throwaway container from the local splunk/splunk image (Splunk 10.6, never started): info, list, read with pass4SymmKey hidden, escaping link refused, find, btool server [general] with source files, all answers ≤ 19.3k chars; server tsc clean + all tests pass (protocol 10, bundle 6); web 70/70 + build; migrations on a throwaway Postgres (54 files) with role/environment checks | **Implemented (read-only)**; not yet on the lab Splunk; editing (P4.4) not started |
| P4.4 | **Phase 4, controlled editing** (ADR-0014 addendum). Separate apply step on the server `deploy/splunk-config/opsx-splunkconf-apply` (SSM document `OpsX-SplunkConfigApply` / SSH user `opsx-splunkapply`; `install.sh --apply`), helper verbs `stage`/`apply`/`restore` only with the apply flag: local `.conf` only, approved SHA-256 or refused, backup under `$SPLUNK_HOME/var/opsx/backups/<op>`, atomic rename keeping the mode, refuses `********`, links, `passwords.conf`; read-only `check` verb (`btool check` lines for the file); reader returns SHA-256. Migration `202612121000_splunk_config_edit.sql` (`edit_roles`, `applier_connection_id`, `splunk_config_drafts`). `splunk-config/change.ts` (editable paths, lint, diff, chunks of ≤ 3,000 chars, operation run/verify/rollback), `config-change.controller.ts` (drafts, validate, request, changes, rollback); operations `splunk.config.apply` / `splunk.config.rollback` (always approved, Admin Override per ADR-0013, production: high risk + change request), operator re-checks requester role and set-up. Web: Explorer › Edit (draft editor with line numbers, side-by-side changes, validation panel, request form), Configuration › Changes (drafts, changes, rollback), Access (edit roles, apply channel, install with apply step), operation drawer shows the file diff. | reader+writer tests 103/103 (stale hash, default/passwords/link/unknown app refused, backup, restore refused after a hand edit, new file + local folder, entry points); server 632/632 incl. change 13 (apply, moved file, tampered content, moved set-up, new file + btool check, unclear answer decided by read-back, rollback + resume read-only); web 71/71 + build; live on a throwaway splunk/splunk 10.6 container: stage → stale refused → apply (mode kept, SHA matches) → btool check flags the bad key → btool attributes it → restore → new app file; migrations on a throwaway Postgres (55 files) | **Implemented**; not yet on the lab; P4.5 (lab verification, investigation links, browser tests) next |
| P4.4a | Owner-found bugs while setting up the reader: (1) AWS rejected `OpsX-SplunkConfig`: `{1,2000}` (and `{1,4400}` in the apply document) exceed the 1,000 repeat limit of the SSM agent's Go regexp; patterns now use `+` and the programs cap the length. (2) The Connection Doctor checked `OpsX-Diagnostic`: the Add form left the SSM document optional (placeholder only), so nothing was saved and OpsX fell back. Now the document is a required choice of OpsX's four documents, the server always saves it, and `ssmDoctor` inspects exactly the configured document (`execution/ssm-documents.ts`: recognises diagnostic, Splunk control, reader, apply step; tests each role's pattern with must-accept / must-refuse requests; flags a name/content mismatch; warns when no document is saved). (3) **Edit connection** (`PUT /api/connections/:id`, Edit button on Settings › Connections): same id so bindings, host-key pins and set-ups stay; empty secret keeps the stored one; type can't change; refused when it would move a Splunk control / reader / apply connection off its document or user; resets the Doctor result, forgets a pinned certificate when the host changes; audited `connection.updated`. | server 646/646 (13 new: every repo SSM document valid for AWS and recognised, the old `{1,2000}` flagged, reader vs apply told apart, loose/older patterns flagged, shell document refused, edit usage rules); web 71/71 + build | **Fixed**; not yet tried on the server |
| P4.6 | **Server File Explorer** (owner requirement change, ADR-0015): a separate read-only agent for any Linux server, `deploy/server-files/{opsx-fsread,fsread.py,install.sh,OpsX-FileRead.ssm.json}`: reads as the unprivileged user `opsx-fsread` (drops from root itself, refuses root), scope in `/etc/opsx/fsread.conf` (default `/`; `/proc /sys /dev /run` always out), extra access only through explicit groups (root-equivalent groups refused), protected files (shadow, keys, key stores, credential files, histories) never shown, secret values hidden on the server (conf/YAML/.env/JSON/URL/PEM), permission-denied and special files marked, binary = type + metadata. OpsX: `server_file_access`, `/api/server-files/*` (same routes as the Configuration Explorer), audited; Doctor recognises `OpsX-FileRead`; connection edits keep it on its document. Web: Platforms › **Server files** (Explorer, Access with install command: scope, exclusions, groups, hidden, SSH); the explorer is now one shared component (`FileExplorer`, modes splunk/server) with server file kinds (scripts, YAML, system configs, logs). The Splunk reader is unchanged. | reader 64/64 (scope, links, protected names, history, .gnupg, FIFO, permission denied, secrets in conf/JSON/.env/URLs, binary magic, big log tail, search by name, entry point); live in a throwaway container: installer creates the user, reader drops from root (works without runuser), /etc/shadow and *.key refused, app.env password hidden, adm-group log readable, /root and a 700 folder = permission denied, /proc excluded, ELF = metadata, uninstall; server tests incl. 10 new; web tests + build | **Implemented**; not yet on a real server |
| P4.4d | **Owner decision (29 Nov): Phase 4 is read-only.** Configuration editing (P4.4) stays in the code but is **deferred and off**: no apply step installed, no edit roles, so no Edit button works and no `splunk.config.apply` operation can be requested. It is out of Phase 4's acceptance; turning it on later needs the owner's go-ahead (install `--apply`, SSM document `OpsX-SplunkConfigApply`, edit roles, an operation policy). | — | **Deferred** (owner) |
| P4.5a | **Links into the explorers** (brief §1 and §6). Investigation › Investigate: **Configuration to check**: per problem kind (`app/config-hints.ts`), the places in that Splunk's configuration that can explain it, opened on the right Splunk: telemetry stopped → effective inputs, the index stanza, splunkd.log; volume → inputs, filtering transforms, metrics.log; quality → props (timestamp/line-breaking), the index, splunkd.log; sourcetype/log type → its props stanza, inputs, transforms; host → inputs, host transforms; forwarder → receiving ports, splunkd.log, serverclass; scheduled search → its savedsearches stanza in its app, limits, authorize quotas, scheduler.log; retention → the index; Splunk health → server, health, splunkd.log. Worded as leads, never causes; shown only when the explorer is connected and the role may view (otherwise it says so). The Effective view runs btool straight away from these links (`run=1`). Splunk environment page (each Splunk server's 360° page) and the EC2 Resource 360° page: **Splunk configuration** and **Server files** buttons when set up for the role (`app/pages/ConfigLinks.tsx`; the Splunk config targets now carry server id and instance id). | web 77/77 (5 new: hints per kind, links) + build; server 655/655 | **Implemented**; browser tests dropped by the owner (Q13: unit tests + manual server checks) |
| P4.5b | **Rest of the brief (read-only):** (1) **what a setting means**: from that server's own `etc/system/README/<conf>.conf.spec` (reader now allows that folder; `GET /splunk/config/:id/explain`, `splunk-config/spec.ts` parses stanzas/keys/types/defaults incl. `<placeholder>` keys and stanzas, cached 6 h): the right panel explains the setting on the selected line, Effective explains any key on click; no spec entry = said plainly, never a guess. (2) **Service state** in Effective: Splunk Control's last read (state, pid, since, mode, when) + REST version/health/start. (3) **Related log lines** under the viewer: splunkd.log tail filtered by the components that act on that .conf (`logFilterFor`), read on request. (4) **Save as evidence**: a file excerpt (lines around the selection or the window) or an effective view is attached to an investigation; OpsX re-reads it on the server, stores content + SHA-256, file change time and hash (`situation_evidence`, immutable, audited `situation.evidence_added`), shown in the investigation's Evidence view; links from Configuration to check carry the investigation. (5) **Customer** filter + label in both explorers' pickers. (6) **Polish**: hide/show the tree, Alt+] / Alt+[ / Alt+W for tabs, paste a path (starting with /) to open it. Readers size their next window from compression (inputs.conf.spec: 6 → 4 reads). | server 660/660 (spec parse/match, evidence excerpts); web 78/78 + build; Splunk reader 105/105, file reader 64/64; live: real 237 KB inputs.conf.spec read in 4 windows and 565 entries parsed (host, crcSalt, whitelist, connection_host found); migrations on a throwaway Postgres | **Implemented**; reinstall the readers on the lab to get README access and the faster reads |
| H1 | **Developer handover** (30 Nov): `docs/DEVELOPER_HANDOVER.md`: overview, per-phase status (Accepted / Lab-verified / Implemented / Partial / Deferred), modules and tables, integration channels and approvals, decisions and reasons, problems met, tests (automated vs throwaway vs lab), unfinished work and debt, deployment and recovery, where to start, Phase 5 prerequisites, roadmap, never-change list. Phase 2 marked Accepted for the lab (owner). Open items Q14, R21–R24 added | docs only | **Done** |
| IA-S1 | **IA restructure S1, skeleton** (`docs/rebuild/IA_RESTRUCTURE.md`, agreed 30 Nov). Navigation registry: 8 working sections (Home, Customers, Problems, Infrastructure, Search, Changes, Automation, Reports) + Settings pinned at the bottom of the rail; Telemetry, Ingestion and Baselines under Customers; Splunk, AWS, Fleet map, Backup & DR and the new **Servers** under Infrastructure; Search Studio its own section; Runs & approvals a view of Workflows; What changed + Activity log one **Timeline** item; Configuration and Server files stay reachable (hidden, searchable). **Customer workspace** `/customers/:id/<section>`: Overview, Environment (its servers + shared ones, Splunk, AWS), Telemetry (Sources, Matrix, History, Volume & quality, Blind spots, Delivery check, Ingestion & licence, Baselines as pills), Problems (alarms, situations), Changes (waiting, scheduled, history, what changed, activity), Map, Evidence, Setup; old `?tab=` links redirect to their section; baselines moved out of Setup. **Server workspace** `/servers/:id/<section>` (`app/pages/ServerWorkspace.tsx`): Overview (registry facts, links to EC2 Resource 360° and the Splunk environment, how OpsX reaches it), Splunk (Splunk control) when it hosts a connected Splunk, Files (server files, Splunk configuration, Effective settings as pills, through the two separate readers); Infrastructure › Servers lists every registered server. No API, RBAC or approval change | web build OK; navigation tests 16/16 (updated: new homes, Settings at the bottom). Per the owner's way of working, no other local tests: checked on the lab after the owner pulls | **Implemented**; lab check pending |
| IA-S1b | **Owner review of S1 (30 Nov): "inside the customer, links still take me to other places; Telemetry and Splunk are repeated".** One rule now (`app/customer-route.tsx`): choosing a customer in the header = working in that customer's workspace. 26 shared routes about customer-owned things (problems, situations, telemetry views, ingestion, baselines, Splunk lists, servers, customer maps, changes, timeline, activity) open inside the chosen customer's workspace, keeping the rest of the address; with "All customers" they show the cross-customer page. A customer's **Splunk environment** (`/infrastructure/:id`, linked from ~20 places) and a customer's **server** (`/servers/:id`) always open inside the customer's Environment section with all their views (Overview, Performance, Health & queues, Control; server Overview and Files); shared ones keep their own page. Switching customer inside a workspace keeps the section; "All customers" opens the shared page for it. Sidebar duplicates removed: Customers › Telemetry, Ingestion & licence, Baselines (now "Across all customers" links on the Customers list). Server workspace no longer repeats Splunk control (it lives with the Splunk environment; the server links to it). Pages hosted in a customer section draw a compact heading instead of a second page band (`InWorkspace` in `app/page.tsx`). Customer Overview links point at its own sections | web build OK; navigation tests 16/16 | **Implemented**; lab check pending |
| IA-S2 | **IA restructure S2, server workspace** (`app/pages/ServerWorkspace.tsx`): sections Overview, **Files**, **Logs**, **Activity**. Files is one explorer per server: the server's file tree (file reader) is the main view; where Splunk is installed (path from the Splunk configuration reader's `info.home`), a Splunk `.conf` opened in the tree offers "Open it with Splunk's features" (effective settings, setting meanings, related logs, same file through the Splunk reader) and back ("Show this file in the server's file tree"); Effective settings as a view. The two readers stay separate on the server; only the screen joins them, by path (`FileExplorer` gained `onActive`). Logs: system logs and, under the Splunk home, splunkd / metrics / scheduler / licence / stderr logs, each opening in Files. Activity: the activity log filtered to events naming the server (`q` = server name; same API, same access). Same sections inside a customer's Environment. No API change | Per the owner's way of working, no local build or test: checked on the lab after the owner pulls | **Implemented**; lab check pending |
| IA-S3 | **IA restructure S3, customer workspace sections.** **Map**: one map with three layers of the same customer (Architecture, Telemetry flow, Impact as pills; the flow and impact pages follow the customer). **Evidence**: "Collected evidence" lists every file excerpt and effective-settings view saved in the customer's investigations (what, from which server and reader, which investigation, when, who, SHA-256, secrets hidden on the server), newest first, linking to the investigation; "Service report" keeps the report. New read-only `GET /api/customers/:id/evidence` (in `situations.controller.ts`, same access as an investigation page, no content returned). Not done: Delivery check as a button on a source (the delivery page takes no source from the address; it stays a Telemetry view). Environment, Problems and Changes already open as the customer's own (S1b) | No local build or test (owner's way of working): checked on the lab after the owner pulls | **Implemented**; lab check pending |
| IA-S4 | **IA restructure S4, investigation ↔ evidence workflow.** S3 checked on the lab first (30 Nov): Aster › Evidence lists the saved evidence and `GET /api/customers/:id/evidence` answers 200; Aster › Map opens Architecture, Telemetry flow and Impact. **Related panel** on every investigation (Investigate view) and on an alarm that belongs to one: the server its Splunk runs on (Splunk Control or the configuration reader's server, never guessed by name), the sending host's server for host and log-type problems, the Splunk service as Splunk Control last read it, the configuration places that may explain this kind of problem (`config-hints.ts`), related `splunkd.log` lines (with Save as evidence), and operations on that Splunk in the last 14 days with a link to everything recorded on the server; worded as leads. New read-only `GET /api/situations/:id/related`. **Evidence** records name their customer and server, and **log excerpts** are a third kind (migration `202612161000_evidence_customer_server.sql`: two columns, the kind check widened, existing rows filled from what they already point at, never guessed); a log excerpt is the end of a Splunk log filtered on the server by the components that act on one .conf (`splunk-config/log-components.ts`), and a saved file under `var/log` is kept as kind log. Evidence cards and the customer Evidence list show the server (and customer). | No local build or test (owner's way of working); lab check after the owner pulls | **Implemented**; lab check pending |
| IA-S4b | **Owner review fixes (30 Nov).** Customers: with one customer chosen /customers opens its workspace; with All customers one tab row Customers, Servers, Splunk, Telemetry, Ingestion & licence, Baselines (nav.ts `tabRow`; views as pills); Servers and Splunk left the sidebar. Header customer picker is one dropdown with a find box. Customer Overview: link row removed, attention rows name their host, expectations capped at 10. Smaller: no "Not checked" while loading, no "no environment", Map what-if as a checkbox. | No local build or test (owner's way of working) | **Implemented**; lab check pending |
| IA-S4c | **Fixes after the S4 review (30 Nov, 55a5dd7).** Config and splunkd.log links from an investigation's Related panel open inside the customer: `/splunk/config?splunk=` and `/servers/files?server=` redirect to the customer's server Files (path, settings and situation kept) when the server belongs to a customer (SplunkConfig.tsx, ServerFiles.tsx). Failing alarms are titled by what went wrong ("Data stopped arriving", "Host stopped sending"…; Unknown keeps the neutral label, runner.ts `titleLabel`). Long log-type cause lists end with "and N more" (situations.ts `someOf`). | No local build or test (owner's way of working) | **Implemented**; lab check pending |
| IA-S5 | **IA restructure S5, shared workspaces.** Changes › Timeline is one stream: What changed (`/api/console/changed`) plus the Activity log's changing actions (AWS calls and configuration, workflow runs, operations; `/api/activity`), joined only in the page; a viewer without Activity access sees a note, not a gap. Search studio ticks the chosen customer's Splunks first; other Splunks are listed below to tick by hand; roles unchanged. Settings › Integrations & access (`/settings/access`) lists every read / run / send set-up and links to its own page; nothing is edited there. | No local build or test | **Implemented**; lab check pending |
| IA-S6 | **IA restructure S6, Phase 2 UX.** Splunk Control refreshes OpsX's stored state by itself (5 s while an operation is open, 1 min otherwise, paused in a hidden tab; a database read, no call to the server); a newer stored reading replaces an older live one. The operations queue and drawer already followed progress. Guided server onboarding: each server's Overview has a Set-up list checked from what OpsX records (reachable, EC2 match, file reader, Splunk configuration reader, Splunk control), each step linking to the page that owns it; AWS/IAM steps are marked as owner steps. Delivery check accepts `?kind=&subject=`; a source's page links to it pre-filled. | No local build or test | **Implemented**; lab check pending |
| PERF-1 | **Situations page stuck on "Loading…" (owner report, 30 Nov).** Measured on the lab through the browser: `GET /api/situations` took 8–30 s and was 1.6 MB, `/api/issues` 3–4.5 s and 0.95 MB; small answers took ~0.2 s, so time followed size. Nothing was compressed, and the Situations page and the app-wide problem reader each fetched the same answer, stacking reads. Fixes: nginx gzips JSON, CSS and JS (not `/api/auth` and `/api/users`, against BREACH); the list keeps only the analysis fields lists use (cause, summary, level, closedBy, impact, potential total; the full analysis stays on `/situations/:id`); the Situations page uses the app's one copy (problems-context.tsx), which never runs two reads at once and pauses in a hidden tab. Worker: since 15:10 UTC each check round took ~500 s (was ~2 s) because Splunk-02 – Cedar stopped answering and each of its 102 checks waited for its own timeout, so every customer's results went stale ("Checks read 2 h ago"); now, after one refused connection or two timeouts within 2 min, its remaining checks that round are Unknown at once ("didn't answer earlier in this round"), asked again after 2 min (runner.ts `skipReason`). Route sweep on the lab (54 shared pages, 31 customer pages): all open; AWS › Security answers 500 (cause not found from the browser, needs the api log); Ingestion capacity, Backup & DR and AWS network map take 12–25 s. With a customer chosen, Queue and Situations open inside the customer's Problems section (S1 rule); they looked unreachable because of the same slow read. | No local build or test | **Implemented**; lab check pending |
| IA-FILTER | **The header customer is a filter, not a move (owner decision, 30 Nov).** With a customer chosen, every sidebar page (Queue, Situations, Telemetry, Splunk, Servers, Changes, Map…) used to redirect into that customer's workspace, so the owner couldn't move between pages. `ForCustomer` (customer-route.tsx) now renders the page as it is; each page filters by the chosen customer (plus shared items), the Servers list included. The customer workspace opens on purpose: from Customers, a customer link, or a customer-owned Splunk or server. Customers no longer redirects either, so its tab row (Servers, Splunk, Telemetry, Ingestion, Baselines) is reachable with any filter. | No local build or test | **Implemented**; lab check pending |
| FIX-AWS360 | **AWS resource pages and Security & IAM answered 500 (1 Dec).** `loadOpsx` (intel.controller.ts) read every non-AWS connection and `opsxMatches` / `investigate.ts` called `host.trim()`; the AWS SSM channels added 29 Nov (file reader, config reader, Splunk control) have no host. The query now skips connections without a host (they can't point at an instance); the Splunk host-name match tolerates a missing host. The AWS account connection itself was fine. Worker (same day): discovery skips a Splunk the checks just found not answering. | No local build or test | **Implemented**; lab check pending |
| AWS-C1 | **Phase 5 AWS rebuild, stage C1 Cost** (`PHASE5_AWS_REVIEW.md`, owner go-ahead 1 Dec, D1/D2/D5/D7 approved as recommended). Server: a month not read yet is `notRead` with the reason, never $0 (`finance.ts thisMonth`); monthly gross comes from the same read as credits (record types), so net isn't an old service total minus newer credits (November showed −$2.08); budgets carry their period; `monthChange` (two last full months by service and usage type); one extra refresh 3 h into a new UTC month (`scheduler.ts billingDue`, D2); `@aws-sdk/client-billing` added (D1; IAM `billing:GetCredits` still the owner's). Web: Cost overview answers spent · budget left (its period) · credits · expected payable at the top, then why the last month changed (facts, then hypotheses), "Why figures differ" (budget vs Cost Explorer with periods, read times, difference), "Could cost less" (idle facts + AWS recommendations), 13 months, this month in detail, budgets, credits. Unit tests added. | No local build or test | **Implemented**; lab check pending |
| AWS-C2 | **Stage C2, Resource 360° as one page.** The ten tabs are one page (`AwsResource.tsx` `OnePage`): Risks and What changed next to Actions, then How it connects, then Health and metrics, Cost, Network, Storage and "Evidence: every field read from AWS" as sections that open on demand; same components, nothing removed; an old `?tab=` link opens and scrolls to its section; the relationship canvas stays at `?tab=workspace`. Attribution (D5, `tag-rules.ts attribution`): a tag rule wins; the account's one customer applies only when no OpsX connection on the instance belongs to another customer, else "customer unclear" with the reason (fixes R18's wrong attribution on the resource page). | No local build or test | **Implemented**; lab check pending |
| AWS-C3 | **Stage C3, Security "What to fix".** Server: every exposure/hygiene indicator carries a guide (`aws/finding-guide.ts`): plain words, why it matters, what to do, class (confirmed configuration · exposure path in configuration · verified by OpsX, never set since OpsX doesn't test · unknown) and the approved action that can help. Web: Security opens on **What to fix**: one card per high/medium risk, worst first, with resource link, response and "Preview a narrower rule" → the security group's Actions (existing `sg.ingress_remove` / `sg.ingress_add`, preview + approval); API names and fields under "Evidence"; unread inputs named as unknown. The single-step `sg.restrict_source` (D4) is **not built yet**: a new write path waits for a lab run. | No local build or test | **Implemented**; lab check pending |
| AWS-C4 | **Stage C4, CloudTrail noise.** `ROUTINE_ACTIONS` (`activity.controller.ts`): agent and service check-ins (SSM `UpdateInstanceInformation` and similar, log and metric delivery). `GET /api/activity?routine=hide|only` and `GET /api/activity/routine` (one count per call for the same filters). The Activity log hides them by default with "Hiding N routine AWS calls: SSM agent check-in (ssm:UpdateInstanceInformation) ×98 · Show them"; the Timeline leaves them out. Rows are kept for forensic use; CSV/JSON export follows the switch. | No local build or test | **Implemented**; lab check pending |
| AWS-C5 | **Stage C5, Accounts & access.** One card per account on top (`Aws.tsx AccountHealth`): connected, identity (Doctor), Regions, resources, last full read, customers; a coverage bar (complete · partial · denied · failed · not enabled · not read yet); **Needs action** grouped by cause from AWS's own error text (`aws/denial.ts`): label, who can fix it ("You: IAM policy" only for a missing allow; SCP/RCP → Organizations administrators, boundary/explicit deny → IAM administrator…), the fix, and which reads. Connection set-up, Doctor, the full read matrix, IAM policy, tag rules and control set-up move under "Advanced" (open when no account is connected). Inventory says why its count differs from the account total (modelled vs everything AWS listed). Guided 6-step onboarding **not built yet**. | No local build or test | **Implemented**; lab check pending |
| AWS-R2 | **AWS workspace redesign after the owner's rejection (1 Dec).** One AWS tab row: **Overview · Resources · Security · Cost · Accounts**; each page switches its own views in the header (no second tab row). Shared kit `app/aws/kit.tsx` (Tile, TileRow, Panel, Gauge, Stack, Ring, BarList, Columns, Disclose, HowTo, Sev, Switch) used by every page. **Cost**: dashboard: tiles with visuals (daily bars, budget gauge with forecast mark, credits applied vs remaining with unknown drawn dashed, payable range), spend by month (select a month) → where it went (bars), what changed (diverging bars, usage types and hypotheses on demand), could cost less; definitions, reconciliation and read times under one "How these figures are worked out"; views Overview · Customers · Details · Data (Trends, Breakdown, Savings, budgets, credits in Details). **Security**: severity tiles (click to filter) + "what OpsX can see" bar; risks grouped by kind with every affected resource (`app/aws/findings.tsx`), why / what to do / AWS evidence in place; security changes and unread sources beside; Identities, Network, Logging, AWS findings behind the switch; Investigations, Exposure and Changes views folded in. **Accounts**: one account at a time in areas Overview (tiles, needs attention by cause, customers) · Connection (how OpsX reaches it, Doctor with "Run again", settings forms on demand) · Coverage & permissions (ring, per-service bars, gaps with who fixes them, full read matrix on demand) · Administration (IAM policy with copy, tag rules, control set-up, organisation) · Regions. **Resources**: List · Map (the AWS network diagram in place) · Compute · Storage · Alarms; old Changes → Activity log (AWS). **Resource 360°** Risks use the same grouped rows. **Customer**: Environment lists the customer's AWS resources (`GET /api/aws/customers/:id/owned-resources`, same attribution as Resource 360°), each opening the one resource page. The new area never falls back to an old page; old pages stay only under `/classic/aws` until acceptance (then deleted, D7). Stage D: web 78/78 tests, build OK; server build OK, 693/693 tests. | Built and tested locally (owner asked for passing tests) | **Implemented**; visual acceptance on the lab next |
| AWS-R3 | **Lab acceptance pass of AWS-R2 (1 Dec, after the owner's pull)** at 1440 px and 375 px. Fixed: Cost opened on December (no cost posted yet on the 1st), so it now opens on the last month with cost; the headline leads with the last full month while nothing is posted; month axis labels were cut off (short ticks, the year on January); the Security "what OpsX can see" tile (16 sources) and its unread list (10 sources) used different lists, so they disagreed — now one list; the header said "no AWS security service enabled" when they were really unreadable (no permission); Doctor failures showed raw AWS errors first — now the fix first, the AWS error folded, and a note when the run is over a week old; tiles were one per row on a phone — now two. Checked OK: Overview, Security, Accounts (all areas), Resources list and map. Not re-checked yet: the fixes themselves on the lab (need a pull). | web 78/78, build OK | **Implemented** |
| P6.1 | **Phase 6 technical design: server environment export, import and disaster recovery** — `docs/rebuild/PHASE6_RECOVERY_DESIGN.md`: reuse map, gaps, export agent (own channel, signed plans, no content back to OpsX), package format `opsx-recovery/1` (age-encrypted parts, signed plaintext index), adapters (linux, files, Splunk two-pass, PostgreSQL, Docker, OpsX), keys held only offline, large-data streaming and resume, stores (OpsX-local, S3-compatible, folder), standalone `opsx-restore`, evidence levels L0–L4, access model, UI, data model, 12 decisions for approval, 6 lab tests, milestones | Design only; nothing built | **Approved 1 Dec (A1–A12 as recommended), ADR-0016** |
| P6.2 | **Phase 6 discovery.** Recovery agent `deploy/recovery/{opsx-recover,recover.py,install.sh,OpsX-RecoveryExport.ssm.json}`: own SSM document / SSH user (sudo for exactly the agent), runs as root, verbs `info`, `discover`, `inventory` (export verbs refused until P6.3), no verb returns file content. Discovery: OS, kernel, arch, CPU, memory, provider from DMI (no network call), mounts with free space, snapshot support (btrfs/zfs/LVM), packages (+ installed by hand), services and custom units, cron, users/groups (no hashes), firewall, listening ports, Docker (containers, compose projects, volumes, images and whether they're pullable), applications: Splunk on the host (version, owner, every index from btool with hot/warm/cold bucket counts and sizes, paths outside SPLUNK_HOME, clustering warning, `splunk.secret` found), PostgreSQL (clusters, databases and sizes), OpsX installs, PostgreSQL and Splunk in containers; other data folders; secrets found (existence only); what won't move; what couldn't be read; sizes measured within a time limit (partial marked "+"), each folder counted once. Full inventory stored on the server (600) and fetched in pages with SHA-256. Server: `recovery/*`, migration `202612171000_recovery_agents.sql`, `/api/recovery/*` (discovery runs in the background, one per server, interrupted runs shown as such), Doctor knows the new document. Web: Infrastructure › Recovery (`/recovery`, `/recovery/:id`): readiness (no server called recoverable: no package yet), one server's discovery, set-up and install command | `test-recover.sh` on WSL Ubuntu 26.04 as user and as root 12/12 (found native PostgreSQL 18, OpsX dev install, Splunk container 6.0 GB; discovery 4 s as root); server build OK, 702/702 tests (9 new); web 78/78 + build | **Implemented**; not yet run on the lab (owner: SSM document + IAM permission for it, install paste, connection) |
| P8 | **Phase 8, universal onboarding** (plan `PHASE8_ONBOARDING_PLAN.md`; ADR-0018/19/20/21). **Add connection: one button, one command** for AWS CloudShell or any Linux server; it discovers, configures and reports, the page follows live and opens the workspace; AWS account, its servers and their Splunk from one paste; Infrastructure › Cloud lists connected providers only; SIEM capability interface; sign-in bypass removed; connections in use can't be broken or deleted; customer scope that fails closed; one roadmap; Home no longer says Clear with nothing connected | Unit tests (server 742, web 78); the pasted command run in a real terminal; a real Linux container connected over SSH; the AWS route end to end against a fake AWS (real documents run as root in containers, stand-in Splunk); smoke test 363/363; browser. **3 Dec, first lab run (Splunk 01 over SSH):** configuration reader over SSH fixed (sudo dropped the request), Splunk read through SSH without port 8089, one-key paste, cancel and repeat without duplicates (also SSH to CloudShell), Splunk's own PostgreSQL no longer listed as an application; proven with real sshd and sudo in an Ubuntu 24.04 container. **Disconnect environment (ADR-0022):** one previewed action for a server, an AWS account or a session, in every state; finished operations survive an account; proven on the owner's orphaned state, with shared and hand-made connections, and reconnecting. **Final improvements (ADR-0023):** customer confirmed inside the pipeline, Splunk service control over SSH or SSM with approvals, Connections › Manage grouped by environment; acceptance run with Aster and Cedar on stand-in Splunk servers: stop, start and restart approved by a second person and read back ; **short signed command (ADR-0024):** 2,200 instead of 64,000 characters, bundle signed and published in the public `opsx-connect`, one-hour enrollment code, offline command kept; tested by downloading from GitHub  | **Implemented, locally verified**; the fixes and CloudShell still to run on the lab (R28) |
| LIC-1 | **Licence and ingestion (ADR-0025, owner 6 Dec):** OpsX's Splunk role gets `license_read` on every new connection; for an existing one the Connection Doctor shows a one-line fix for the Splunk server (connection kept). Three limits kept apart: **customer allowance** (contract total over the customer's dedicated Splunks plus its assigned indexes on shared ones; versioned, checked 80 % / 100 %), **Splunk licence** (read from licenser, shown separately), optional **index allowances**. Ingestion & licensing shows today, remaining, %, end-of-day estimate, 30 days and recorded violations; the onboarding pipeline has an Ingestion allowance step | Unit tests, builds, smoke test, live check of the role fix and the licence-log searches on a temporary local Splunk | **Implemented, locally verified**; Aster Finance check after the owner's pull and the role fix |
| P6.3–7 | **Phase 6: export, restore, disaster recovery (owner, 7 Dec).** Agent 0.2.0: signed export plans (OpsX's Ed25519 key, checked with OpenSSL; ROOTS/DENY win), background jobs with progress, cancel and resume, tar → zstd → 1 GiB parts each a separate `age` file for the owner's public keys, stores: OpsX's volume (one-job upload token) or a folder; adapters linux (merged), files, PostgreSQL (dumps), Docker (compose, volumes, images), Splunk (live-no-hot / two-pass with Splunk › Control / live), OpsX, Wazuh (partial). `opsx-restore` (standalone, stdlib): verify, unlock, inspect, plan (dry run), apply (journal, never overwrites, --move-aside), check, report. OpsX: keys (public only), stores, planner (size, risk, downtime, compatibility, exclusions), approvals (not the requester; Admin Override rules), worker jobs, signed packages, L1 re-hash, downloads (password), restore through OpsX with automatic L3/L4 evidence, report import, schedules with a standing approval and retention, Recovery pages | `test-export.sh` 23/23 (export, forged plan, DR restore on a clean container, tampering, wrong key, never overwrite); `test-opsx-flow.sh` 36/36 (through a throwaway OpsX and two SSH servers: request, approval by another person, export, signed package L1, password download, restore to a second server with automatic L4 evidence, DR restore of the downloaded tar with the break-glass key and no OpsX, audit). Docker, Splunk, OpsX and Wazuh capture and restore are written but not yet run in a test; server and web builds and tests | **Implemented, locally verified**; not run on the lab (needs the VPC route to OpsX and the connection command again); offline command over its paste limit (open) |
| P6.8 | **Application backups (owner, 8 Dec; D1–D4).** Recovery is a dashboard with one card per discovered application: status, last backup, storage, schedule; **Back up now**, **Schedule** (a backup policy approved once by another SOC lead or admin covers scheduled runs and Back up now; secrets or downtime approved each time), **History and download**. Agent 0.3.0 checks completeness before encryption (paths, parts read back, files on disk vs archive, Splunk indexes, databases, volumes) and writes an encrypted `APPLICATION.md.age` (contents, versions, Linux and Windows commands, dependencies, platform-specific files, compatibility). Verified = complete + intact (L1). OpsX restores nothing: restore route, fetch route and restore UI removed. `GET /recovery/apps`, `POST /recovery/apps/backup`. Tests: `test-export.sh`, `test-opsx-flow.sh` rewritten for the application flow; runbook `docs/runbooks/recovery.md`, ADR-0016 amendment 2 | Server 785/785, web build; `test-export.sh` and `test-opsx-flow.sh` in throwaway containers; smoke test | **Implemented, locally verified**; Cedar Splunk backup through OpsX after the owner's pull |
| CON-U | **The connection command updates and repairs (owner, 8 Dec; ADR-0021 amendment).** Run again on a connected server or in a connected account, the same command recognises it from what OpsX puts in the command (instance or host-key fingerprints, environment, control, Splunk health, OpsX's SSH key fingerprint; no names or secrets), compares agents, settings, SSH access and the Splunk sign-in (in AWS also roles, documents, Systems Manager, agent versions, port rules) with this version, shows only what differs, asks once, applies and checks again. Keeps OpsX's SSH key and the Splunk token unless they don't work (OpsX keeps its key when the line says so); `--change` asks everything again. Runbook `connect-environment.md` | connect tests 40/40 (7 new: CloudShell update, nothing to change, older document, --change; server current, outdated, repair, unknown), `deploy/connect/test-reconnect.sh` 18/18 with the real installers, server 792/792, smoke test (re-run keeps the key, one server) | **Implemented, locally verified**; Cedar re-run after the owner's pull |
| P6.9 | **Simple export (owner, 8 Dec; ADR-0016 amendment 3).** Card › Export: to OpsX (download; deleted 24 h after the download or after 7 days) or kept on the server's disk, chosen per export; encrypted, or on a lab server an admin's authorized export without encryption (warning, password, audit, no secrets). Built-in stores, upload-only port 5181 on the private address (`opsxctl`), the connection command allows connected servers to reach it. Keys, stores and policies under Advanced. Agent 0.3.0: plain parts, `manifest.json`, `APPLICATION.md` | `test-export.sh` 45/45, `test-opsx-flow.sh` (simple export section), connect tests, server and web tests, smoke test | **Implemented, locally verified**; Cedar export after the owner's pull |
| P6.10 | **Backup storage on S3 (owner, 8 Dec; ADR-0016 amendment 4, stages 6.1–6.2).** Assessment `PHASE6_S3_RESTIC_ASSESSMENT.md`; set-up inside the connection command (buckets listed, one chosen, stack `OpsX-Backup-Storage`: 3 roles + assume permission + bucket policy; lifecycle rules added next to the bucket's own; deletion check with the owner's sign-in; reported to OpsX, which registers and tests it; a run again asks nothing and changes nothing when current); Restic 0.19.1 pinned in the server image; Recovery › Backup storage (S3): bucket only, account and region found, a real test of tags, isolation, deletion protection and Restic, plus a check without OpsX for CloudShell | template checks, connect tests 47/47 (6 storage; fix 8 Dec: the deletion check's upload used /dev/null, which AWS CLI v2 refuses; a run again after that stop resumes with nothing made twice), server 799/799 (s3.test.ts), web 83/83, image build + Restic flags | **Implemented, locally verified; real AWS test after the owner's CloudShell run and pull** |
| P6.11 | **Backups in S3 end to end (owner, 8 Dec; ADR-0016 amendment 4 point 5, stages 6.3–6.8).** One Restic repository per application (password sealed, escrowed for the recovery keys), agent 0.4.0 streams each part into Restic straight to S3 with a one-hour writer session; backup types config/data/complete; Back up now · Schedule · Export · History on each card; verification reads every file back from S3; retention by forget + prune; downloads streamed from S3; retrieval commands for Linux and Windows; usage and cost; Admin Override in lab | `test-s3.sh` (agent against an S3 gateway), `backup.test.ts`, server and web tests, smoke test | **Implemented, locally verified; Cedar after the owner's pull and one connection-command run** |
| P6.12 | **Recovery key generated in OpsX (owner, 8 Dec).** *Generate recovery key*: age X25519 made in the browser (Web Crypto, or RFC 7748 in BigInt where Web Crypto isn't available), private key only as a file download, never sent; register needs the download and a ticked confirmation; manual registration under Advanced; offered in Backup storage when no key exists | `agekey.test.ts` (Node's X25519, RFC 7748 vector, Bech32), both paths checked with the real `age`/`age-keygen`, web build and tests | **Implemented, locally verified** |
| P6.13 | **Phase 6 finished: one backup system (owner, 8 Dec; ADR-0016 amendment 5).** Old package path removed (agent age writer, OpsX/server-folder stores, upload port 5181 in nginx/compose/opsxctl/connection command, simple and whole-server exports, unencrypted export, store management, restore verbs, old card and export form); older packages stay listed, downloadable and deletable. Agent 0.4.1 (S3 only): secrets sealed to the server's own RSA key (no plaintext in SSM history), Restic's session from a local token-protected endpoint and renewed by OpsX while a backup runs (no one-hour limit), resume of an interrupted backup, cleanup of failed ones, the server's RATE_LIMIT as a cap; retrieval command without bunzip2; upkeep unlocks stale locks; Recovery is the one recovery page (the AWS Backup & DR page and its API `/api/aws/recovery` retired, data kept). Two bugs found by the flow test: a failed or interrupted job's status (its `error` next to its `state`) was read as a failed call, so the job stayed "running" forever; and a killed backup's Restic lock blocked delete, now cleared (stale locks only) by the agent before each backup and by OpsX before forget | `test-s3.sh` (agent: sealing, renewal, kill + resume, restic check), `test-opsx-flow.sh` rewritten (OpsX + agent + S3 gateway + STS stand-in: approvals, verify, escrow + recovery key without OpsX, download, retrieval without bunzip2, policy + retention, renewal, continue, delete + upkeep, no secret in logs or audit), server and web tests, smoke test | **Implemented, locally verified; Cedar after the owner's pull and one connection-command run** |
| P6.14 | **Phase 6 final: environment-wide recovery (owner, 9 Dec; ADR-0026).** Root causes of the real Cedar/Aster test fixed: a disabled Splunk index (splunklogger) has no folder and was reported missing (now "nothing on disk"; an enabled index without its folder is missing); data-only backups missed index folders outside `var/`; hot buckets were left out while the backup was called complete (now included, crash-consistent; leaving them out is incomplete); Splunk 10's own PostgreSQL is dumped with its own `pg_dumpall`; Splunk in a container (Aster) was filtered out and servers without a recognised application were hidden; OpsX was only seen with an agent on its host; storage showed 0 B (now measured from S3's objects after each backup and daily); a repository check could run during a backup and kept only Restic's last lines (now skipped while busy, explained with a reason and action); retention could remove the last usable backup. New: agent 0.5.0 (programs, ports, custom services, MySQL/MariaDB dumps, container bind mounts, processes listed without ptrace); resources of the whole environment with protection from real backups; signature catalog (built-in + admin-added); targets per compose project, container, folder and system settings; policies with a scope (target, server, servers, customer, unassigned, environment, OpsX) and daily/weekly/monthly/interval schedules in a time zone, pause, run now, retries, failure notices; queue (one per server, `OPSX_BACKUP_CONCURRENCY`); continuous discovery with a change log; six separate results per backup and recorded restore tests; OpsX's own backup with the master key escrowed; environment manifest for a move (AWS, Azure, GCP, on-premises) stored encrypted in S3; customer isolation on jobs, backups, environment and policies | `environment.test.ts` (resources, schedules with DST, scope, retention, signatures, manifest), `test-s3.sh` (Splunk indexes, hot buckets, embedded PostgreSQL, MariaDB), `test-opsx-flow.sh` (policies, auto-coverage, retention, OpsX itself rebuilt from the recovery key, manifest, isolation), server and web tests, smoke test | **Implemented, locally verified; real AWS after the owner's pull and one connection-command run** |
| P6.15 | **Recovery & Portability reorganised (owner, 9 Dec).** One page, six sections (Overview, Resources, Policies, Backups, Migration, Settings; `?tab=`) and one environment selector shared by all (whole environment, a customer, no customer, an environment label; `?scope=`). Overview: protection numbers, priority actions grouped by reason, one line per server, set-up checklist. Resources grouped (server, type, protection, customer/environment), closed by default, details on demand. Policies: edit added (API existed), new policies start from the selected environment. Backups: open requests first, history filters. Migration: destination, readiness by reason, compatibility, manifest for the selected environment. Settings: storage, keys, discovery, signatures, security. No API, security or automation change | web build and tests, `test-opsx-flow.sh` (kept stack, page checked in a browser), smoke test | **Implemented, locally verified** |
| P6.16 | **Recovery simplified: one workspace (owner, 9 Dec; ADR-0026 amendment 1).** Discover → Select → Save → Schedule → Monitor → Retrieve. One tree (Everything › customer / Internal / Shared / Unassigned › server › five categories) with tri-state checkboxes, *Back up now*, *Save schedule*, *Retrieve*; one status per item; Activity, Schedules, History and Settings folded below. Removed: the six sections, resources/policies/migration views, `/recovery/environment`, `/policies*`, `/environment/manifest*`, `/apps/backup`. Schedules store the selection (new items covered automatically), saved by engineers without approval; secrets need a SOC lead/admin password once; downtime never scheduled. Agent 0.6.0: folders as native Restic snapshots (incremental, permissions kept, unreadable files named), SERVER.md/server.json per backup, Splunk's PostgreSQL via its `.pgpass`, agent folders never offered. Verification lists folders in S3 instead of reading them back; upkeep re-reads 1/30 per check. Connection set-up stores the full inventory (old summary-only bug). OpsX's own backup holds ENVIRONMENT.md. Retrieval: one command per selection onto any machine, RETRIEVAL.md. Real AWS checks still to do by the owner: Splunk PG dump on the real servers, a real retrieval, S3 sizes, OpsX self-backup. | agent test 60/60 (native snapshots, incremental, .pgpass login, SERVER.md, interruption), flow test 99/99 (selection, back up now, schedules covering new items, retention, retrieval on a separate machine with pg_restore, OpsX itself, isolation), server and web unit tests, smoke test, page checked in a browser (mobile, tablet, desktop) | **Implemented, locally verified** |
| P6.17 | **Phase 6 final: Export to S3 and the real-test fixes (owner, 10 Dec; ADR-0026 amendment 2).** Splunk 10's own psql couldn't load libpq.so.5: agent 0.7.0 finds an application's libraries inside its installation (ldd), tells library from login failures, copies a stopped embedded database as files and names the databases dumped. Tree and Activity from one response and one refresh; queued backups say Queued. Left-out secrets (splunk.secret) named on the item and in exports and retrievals. **Export to S3**: any selection, newest usable or as of a time, prepared by the worker from the saved backups as ordinary files under exports/ (tar.gz folders, dumps, SERVER.md, ENVIRONMENT.md, manifest, checksums), age-encrypted to the recovery keys, read back and compared; streaming, sessions renewed, continue after interruption, expiry 1–30 days, delete; a download-and-decrypt command or the owner's own AWS access. Retrieve continues in the same folder after its one-hour sessions. Bucket rule for exports/ 7 → 30 days. | agent test 61/61 (Splunk's psql failing on libpq.so.5 reproduced, then dumped via its own libraries and .pgpass; lock waits), flow test 132/132 (Export to S3: preview, prepare, repositories untouched, encrypted layout, download and decrypt on a separate machine, pg_restore and tar of the content, delete, expiry, OpsX itself; Activity during a running backup; Queued; retrieval continuation; isolation), server and web unit tests, smoke test, page checked in a browser (mobile, tablet, desktop) | **Implemented, locally verified** |
| P6.18 | **Phase 6 closed: Export to S3 removed, storage hardened (owner, 10 Dec; ADR-0026 amendment 3).** Export to S3 removed (Retrieve is the portability path): API, worker, page, exports/ permissions and tables; the worker deletes its leftovers once, the bucket's exports/ rule (1 day) is the backstop. Versioning on with older versions kept 30 days; nobody deletes an object version by a request; OpsX's roles can't change the bucket; upkeep sessions narrowed to one repository; storage measured over all versions. Leftovers of failed or cancelled runs forgotten by daily upkeep. Repositories no longer used listed, removable by an admin only after a file-by-file proof. Storage test extended with the new rules. | Flow test on the merged tree 117 passed, 0 failed; agent test 61 passed, 0 failed; smoke 389 passed, 0 failed; recovery and onboarding unit tests 129 passed | **Implemented, locally verified**; real AWS after the owner's pull and connection command |
| FI1 | **Final improvements part 1 (owner, 11 Dec).** Sidebar: static muted headings, every entry visible with its own icon, the current page lit. KPIs page removed (response times moved to Situations; the API and report figures stay). One Change History replaces Change requests, Operations and Timeline in the navigation: every write through the API is recorded centrally (`change-recorder.ts`: the handler's own audit entry or a generic one, failures included, secrets removed), with who, what, where, before/after, result and evidence, searchable and opening in place. Send to manager from the header of any page (a proposal with that page as context), from every recorded change (the note after each change, Change history) and next to actions (Recovery backup); always delivered in OpsX, by email and Slack when set up; it informs, never approves. Recovery & Portability redesigned: cards per customer, shared and OpsX, servers as cards, five views instead of stacked folds, storage by customer and by server and application from S3 measurements (all versions, nothing counted twice) with daily growth, versions and retention; Retrieve and downloads out of the page (API and the runbook's recovery without OpsX stay). Diagrams: only a verified hop carries moving data (degraded slower, disconnected and unobserved still), one legend. | Smoke 402 passed, 0 failed (13 new: recorder, failures, redaction, Send to manager); flow test 117 passed, 0 failed; web tests 96 passed; server unit tests pass (change recorder 5 new); S3 measurement against the bucket: 10 of 10 repositories identical to the byte; pages checked in a browser at 1600, 1440 and 800 px | **Implemented, locally verified**; real data after the owner's pull |
| FI2 | Final improvements part 2 (11 Dec) | Sidebar without glow, Settings folds; Slack removed (email only, notification log); shared table keeps names readable (IAM roles), shared state matrix (telemetry, AWS coverage) with full screen and CSV/PNG/print; telemetry: fleet overview globally, matrix/history/delivery per customer, history grouped with load-more; ingestion analysis per customer (licence-log contributors, comparisons, unusual days, month estimate, advice; unknown never 0); servers as cards (files vs commands, the connection used); Splunk diagnostics inside each Splunk server, connect failures no longer called timeouts; charts and diagrams keep a readable height; AWS: no customer cost allocation, resource network as boxes with one permitted-traffic table, accounts in three areas with problems first and coverage by category and Region, support-plan / temporary / SCP causes; scale fixture (test/fixtures/scale, deploy/test-scale.sh) | see the report in the session |
| FI3 | Final improvements part 3 (12 Dec) | AWS accounts as one workspace of compact boxes (connection health, permission issues worst first with who fixes them, coverage by service category and Region, Regions, collectors as switches by category, ownership, management) with drawers instead of long pages; IAM vs organisation SCP vs support plan vs not enabled vs not in Region vs off vs temporary; resource details for every type: signals, needs attention (what, why, what to do, evidence), two independent columns, storage with allocated EBS apart from measured filesystem use, snapshots and risks, AWS record and security evidence in drawers; Actions say a shared reason once; Recovery: storage grouped by customer with subtotals, filters and sorting, original vs Restic vs S3, schedule cards and a validated form, activity summary with progress and a timeline, settings as boxes with destructive actions marked; Home and Recovery capped for many customers; network and relationship panels laid out by their own width; UI fixtures (test/fixtures/ui) | see the report in the session |
| FI4 | Final improvements part 4 (12 Dec) | One workspace per resource: a Splunk (`/splunk/:id`, its configuration folded in as a view) and a server (`/servers/:id`) open the same page from every entry point, never embedded in a customer; identity line (what it is, whose, where it runs) and "Back to …"; sidebar Services (Splunk, Servers, Telemetry) instead of hidden tabs under Customers; Playbooks moved to Settings › Automatic investigations with each problem's automatic findings in its side panel; Automation access in Settings; the header customer filter only on fleet lists (never on Cloud, a resource or a customer's own workspace; opening a customer no longer sets it; stale `?customer=` dropped); AWS ownership from evidence (dedicated / shared / internal accounts; tag rule, registered server, dedicated account, else unassigned) with an admin control; map and reasons in `docs/rebuild/NAVIGATION_MAP.md` §0 | see the report in the session |
| FI5 | Final improvements part 5 (12 Dec) | Customers is the one portfolio workspace: Services section removed; Servers, Splunk, Telemetry, Ingestion & licence and Baselines are its tab row of fleet summaries; every customer in them opens its own workspace at the matching section, the same page as from the customer; a customer's server or Splunk has one address inside the customer, shared and internal ones their own page; breadcrumbs name customer, section and resource; Ingestion summary with status, filters and customers without an allowance, no reading is unknown; Blind spots by customer; tables past 24 entries; one selected-tab look from shared tokens; `docs/rebuild/NAVIGATION_MAP.md` §00 | see the report in the session |
| FI6 | Final improvements part 6 (12 Dec) | One motion system (page, tab, switch, figure, panel, progress; reduced motion kept); one selected look in sidebar, tabs, switches and filters, line slides; Report on every page with evidence and in side panels: A4 documents from the page's own data (charts, matrix, whole maps), engineer and customer copies cleaned on the server, numbered, signed, listed in Reports, sendable to a manager; PDF, PNG, CSV, signed file; old print rules removed; `docs/runbooks/reports.md` | see the report in the session |
| LVL-1 | **Edit level on the source pages (owner, 6 Dec):** the host and sourcetype pages show the current reporting level with what it means, and an Edit level button (engineer and up; viewers only see the level). The Log types tab shows each approved log type's level with its own Edit level; the expectations list has one per check. All use the existing level editor (`LevelSheet`, `POST /api/baseline/:id/level`): reason required, new version, open alarm carried, audit `baseline.level` with from, to, reason, user and time. Baselines, Matrix, Problems and alerting read the same item, so they follow at once | Web build and tests, smoke test | **Implemented, locally verified** |
| HOST-1 | **Host discovery and log-type monitoring before Cedar (owner, 6 Dec):** host profiles (OS, version, address, type, role; each *reported* or *inferred*, Unknown without evidence; first/last seen, customer, Splunk, indexes); every host's log types learned (one-type hosts were left out before, so Aster showed 16 of 23 hosts), with first/last event, events and licensed volume (24 h), rhythm (continuous, periodic, continuous with pauses, irregular) and status; first proposal after 2 days marked provisional, final limit proposed again at 7 days if it differs; one-type hosts stay with their host check; matrix says "monitoring isn't set up" instead of "no host lost a required log type", shows OS, hosts known/reporting/missing and the 40-column limit; host page explains that one arriving log type proves nothing about the others. Bulk approval reused (`POST /baseline/visibility/approve`) | Unit tests, builds, smoke test; live check of every new search on a temporary local Splunk (WinHostMon OS reported, single-type host learned, volume per pair) | **Implemented, locally verified**; Aster check after the owner's pull (next discovery relearns at once) |
| LIC-2 | **Ingestion consistency before Cedar (owner, 6 Dec):** Customer detail, Customer overview, Home and the old Home lead with the customer allowance (index allowances kept, shown as optional limits inside it); Splunk licence sizes switch MiB/GiB (no more "0.0 GiB"), percentages keep a decimal below 10 % and are labelled with Splunk's licence day; Home's 14-day chart counts the customer's days, not UTC days; the unit "GB" that meant 1024 MiB is now "GiB"; a licence read refused by Splunk turns a passed Doctor result into Partly until the Doctor runs again | Unit tests (server, web), builds, smoke test; browser check on Aster | **Implemented, locally verified** |
| AUTH-1 | **Username sign-in, no MFA, no typed setup token** (owner, 2 Dec; ADR-0017): unique usernames (existing users get theirs from their email), optional email, one password check with a shared lock for sign-in, password change and critical approvals, first admin without a token on localhost or a tunnel and with `opsxctl setup-link` elsewhere, Users & roles edits name, username and email | Server and web tests and builds, migration on existing users + rollback, smoke test, browser check on a throwaway stack: results in the session report | **Pushed** (`0588a74`, `f9758aa`) |
| P5 | **Phase 5, Cloud Financial Intelligence** (owner go-ahead 30 Nov; design and review `docs/rebuild/PHASE5_DESIGN.md`). Server: the billing collector gains a 13-month history by service (at most once a day; region, account and record type widen to 13 months on that run), customer allocation by linked account and allocation tag key (before credits), and credits from the AWS Billing API `GetCredits` (only once `@aws-sdk/client-billing` is approved, Q15; until then "unavailable"); anomalies read at most once a day; new parts run after the existing ones so the request budget protects them. `aws/finance.ts` (pure): 13-month history (before credits, credits, net, change), budgets with remaining each on its own, credits as AWS reports them (+ "lasts about", labelled estimate), this month's actual / forecast / expected total / **payable range with assumptions**, allocation into customers / shared / unattributed that adds up, freshness of every part, AWS's delays. `GET /api/aws/billing/:id/finance` (stored data only, no AWS call). Migration `202612151000_aws_cost_finance.sql`. Web: Platforms › AWS › Cost rebuilt (`app/pages/AwsCost.tsx`): brief with the month's answer; pill views Overview (month so far, rest-of-month estimates, budgets, credits, 13-month bars), Trends (month table, service × month, increases with evidence), Breakdown (usage types, Region/account/charge type; resource level shown unavailable), Customers (allocation with provisional R18 banner, shared, unattributed, rules), Savings (AWS recommendations with their basis, idle resources), Data (every part's read and state, AWS delays, reconciliation, connection). Two figures that should agree but come from different reads say by how much and why. Old page at `/classic/aws/cost` | server 682/682 (22 new: credits parsing, allocation key, history, budgets, credits view, payable range, allocation buckets, freshness; refresh with fake AWS clients: parts order, 13-month window, daily gating, allocation grouping, credits unavailable without the SDK, request budget stops new parts first); lab IAM policy generator test unchanged; web 78/78 + build; page checked in the browser against a throwaway local mock whose figures come from the real `finance.ts` (desktop, phone 375 px without sideways scroll, credits known and unavailable) | **Implemented**; not run against the lab (tunnel down); owner decisions Q15–Q18, lab checks R25 |
| Q1 | Keyboard, reduced-motion and half-screen passes over the screens changed in P0–I1 | **Locally Verified**, 25 Nov, Dev 2 | See "Q1 · Accessibility and width passes" below |
| T1 | Topology data trust: no traffic animation on links, folded host groups take their worst member's state, source → Splunk hop delivery state, connections and their evidence in the hover card | **Locally Verified**, 25 Nov, Dev 2 | See "T1 · Topology data trust" below; browser-checked (Cedar telemetry flow) |
| S1 | Splunk environment overview: the figures are one `StatStrip`, open problems are listed in the top card (the bottom "Problems on this Splunk" card is gone, and its link now goes to the customer's problems), and the diagnostics card names the component in place of the server's "No general description" placeholder | **Locally Verified**, 25 Nov, Dev 2 | Browser-checked on Splunk-02 – Cedar |
| A1 | Resource 360° actions in place: Operate (the actions and recent operations) moved from the bottom row into the inspector column beside the map; the bottom row is now Changes and Cost | **Locally Verified**, 25 Nov, Dev 2 | Browser-checked on opsx-splunk-02 at 1440 px; write buttons still need the owner's server test |
| S2 | Splunk environments list: figures as one `StatStrip` (server and scheduler figures link to their views), filter as `FilterChips`, cards without boxes-in-boxes or hover lift, and a card no longer repeats the health warning its sentence already names | **Locally Verified**, 25 Nov, Dev 2 | Browser-checked on both lab Splunks |
| R15 | One open-problem count from the server: `GET /api/problems/summary`, `portfolio[].problems`, `overview.counts.open_problems`; old pages and palette read it through `openOf()` | **Locally Verified**, 26 Nov, Dev 2 | Unit tests (`problems.test.ts`), SQL run on a throwaway Postgres with all migrations; web checked against the current (older) server: falls back and labels alarms. Needs a deploy |
| S3 | Splunk sub-views (performance, diagnostics, searches, forwarders): figures as one `StatStrip`; performance title and figure say "Splunk health warning" (what they count) instead of "servers not healthy"; Splunk's long health text is two lines with "Full text"; forwarders show no zero strip when none are reported | **Locally Verified**, 26 Nov, Dev 2 | Browser-checked all four views on lab data |
| T2 | Telemetry pages: Sources opens as a table past 24 sources (cards stay one click away); a silent sourcetype is grouped as "Log type missing", so the "Not reporting" group matches the title (was 42 vs 18); card figures are one line, not three boxes; History and Volume figures as `StatStrip` | **Locally Verified**, 26 Nov, Dev 2 | Browser-checked Sources, History, Volume on lab data |
| C2 | Changes and Automation: Change requests no longer says "Nothing waits" three times or shows a second "New change request" button (the empty note alone speaks, with a link to Change history); Scheduled title "No approved change open" instead of "0 approved changes open"; figures as `StatStrip` (requests, scheduled, activity log, runs & approvals); Workflows and Servers filters as `FilterChips` instead of figure-shaped buttons; Servers shows no zero chips when empty | **Locally Verified**, 26 Nov, Dev 2 | Browser-checked all six pages on lab data; write actions unchanged |
| C3 | Reports, Settings and the remaining pages: new `KpiStrip` (`app/page.tsx`) draws a row of `Kpi` figures as one strip (same look as `StatStrip`, keeps each figure's link, state and children); used on KPIs, Connections, Users, Platform health, Lab, AWS, Map, Investigations, Ingestion, Ingestion detail, Customer 360° and Source detail. KPIs "time to detect by level" now names its count ("5,498 alarms") | **Locally Verified**, 26 Nov, Dev 2 | Browser-checked KPIs, Connections, Users, Audit, Platform health, Lab, Map, Ingestion detail on lab data |
| Q2 | Consistency pass (scripted scan of 49 pages: one h1, tab rows, "issue" wording, "1 …s" plurals, "now ago", 0-titles, crashes, undefined/NaN, leftover figure cards): "issue" → "alarm" in Notifications, search groups, map panel and Resource 360°; "(s)" plurals fixed (Platform health, API integrations, KPIs); "read now ago / never ago" on Home and "now ago" for resolved problems fixed; Email sign-in no longer shows its title twice. Still drawn by old components (consistent but older look): AWS Explore, Security, Cost, Accounts, Recovery, Operations, part of Map, Activity log, Change history, My account, Email sign-in | **Locally Verified**, 26 Nov, Dev 2 | Scan re-run on the fixed pages; no crash, undefined or NaN on any of the 49 |
| Q3 | Old pages inside V3 look like V3 (CSS only, `console/ops.css`, logic untouched): old figure tiles (`.dk-tiles`) inside `.legacy` draw as the V3 strip with the heading number face; an old page placed straight in a V3 page gets the 16 px section gap it lost (`.v3 > .legacy`). Covers AWS Cost, Recovery, Accounts, Explore, Operations, Activity log, Change history, My account, Splunk health tab, Customer 360° tabs. A full rewrite of the old AWS components (about 6,000 lines, with write flows: snapshots, restore tests, templates) is not done: it needs the owner's server test of every write | **Locally Verified**, 26 Nov, Dev 2 | Browser-checked Accounts, Recovery, Activity, workflow editor, plus a scripted check of 7 pages (no crash, no sideways scroll) |
| A2 | AWS read-only views: Explore › Inventory rewritten in V3 parts (`app/pages/AwsInventory.tsx`: category chips with counts from the facets, search, account/type/Region filters, sortable table with paging, deleted rows, unread services named above the list; same API `GET /api/aws/inventory`). **Bug fixed:** Explore › Changes used `?view=` for its own switch, the key Explore uses for its views, so every click there jumped to the inventory; it now uses `?sub=` and a small segmented switch instead of a third tab row; "issue" → "alarm" there. Regions (world map) and Cost keep their old components, restyled by Q3; Cost has writes | **Locally Verified**, 26 Nov, Dev 2 | Browser: inventory chip/filter/row link on 78 real resources; all three Changes views |
| M1 | Phone width (375 px) pass over 44 pages: page titles keep the full width on a phone (actions wrap below instead of squeezing the title into a narrow column, `PageHeader`); sideways scrolling removed on Connections (grid track grew to a long customer select), Activity log (long IAM role name) and Recovery (long volume ID); old components break long AWS IDs and ARNs at the edge (`.legacy { overflow-wrap: anywhere }`) | **Locally Verified**, 26 Nov, Dev 2 | Scripted check: 0 px sideways overflow on all 44 pages at 375 px; mobile menu opens |
| A3 | AWS › Accounts & access › Regions map rewritten in V3 parts (`app/pages/AwsRegions.tsx`, same API `GET /api/aws/regions`, map geometry shared with the old view): AWS Health state first, map with legend, the selected Region beside it (the three facts apart, a figure strip per account, alarms), "Every Region" as a sortable table with All / Monitored / Enabled / Health events chips; plurals fixed; "Open its map" now opens Explore › Map on that Region. `StatStrip` and `KpiStrip` draw their rules per cell, so an unfilled last row is plain card, not a grey block | **Locally Verified**, 26 Nov, Dev 2 | Browser at 1280 and 375 px: map, Region select from the list, chips; KPIs strip rechecked |
| D1 | **New design language** (owner approved the prototype, 26 Nov): rules in `docs/design/DESIGN_LANGUAGE.md` (principles, layout, OpsX colour tokens incl. purple for hypotheses, type, status shapes, components, motion, honesty, accessibility, per-page checklist). **Home rebuilt in it** (`app/pages/Home.tsx`, live data, same APIs): freshness pills, brief (count orb, severity, one-sentence headline, hypothesis, primary action, chips), ranked queue → problem side panel (`?open=`), customer posture with 14-day ribbon (click scopes the page), data path with the suspected break, ingestion against allowance, signal pulse (flapping), AWS ring + conditions → AWS side panel. Primitives: `StatusPip` (`app/status.tsx`), `.ox-*` and `--color-hypothesis` (`app/app.css`). Previous Home kept at `/home/previous` for comparison. The shell (icon rail, scope segments in the top bar) is **not** changed yet: waits for the owner's approval of Home | **Locally Verified**, 26 Nov, Dev 2 | Browser on live lab data: all six panels, queue → panel → Back, AWS panel, scope via customer card, light theme, 375 px (0 px sideways) |
| D2 | **Design language across the platform** (owner approved Home, 26 Nov): icon rail with a flyout per section (rail by default; widened state remembered), scope switch with status shapes and counts in the header (picker when more than 4 customers), freshness pills; every `PageHeader` is a brief band tinted by its state; every `Section` is a panel; `StatusBadge`/`StatusDot` draw the status shapes; shared blocks in `app/ds.tsx` (Home, Problems rows, Customers cards use them); old embedded cards restyled as panels. Owner's testing rule from now on: build + unit tests + clean build per change, push, then one browser pass on the server after the owner pulls | **Server-tested**, 26 Nov, Dev 2 | Type check, 54/54 web tests, clean build OK. Server pass after the owner pulled: 61 pages loaded with no crash, no console error, no undefined/NaN/"now ago"; 18 read-only interactions passed (Home problem and AWS panels, hygiene toggle, header scope switch and back to All, Problems panel, Telemetry cards/table/log types, Splunk chip and table, AWS inventory chip, Changes sub-view, Regions select, Customers cards → customer page, Workflows chip, rail flyout). Found and fixed: rail labels spilling out of the 68 px rail; AWS Security view pills widening the page (65 px). Known: the Splunk health tab's old verdict card keeps its own h1 |
| D3 | Deeper tabs: the old shared status components (`Tag` in `console/deck.tsx`, `StateBadge` in `kit.tsx`) draw the design-language status shapes, so every old view inside V3 (AWS Cost, Recovery, Operations, Security sub-views, change detail, investigation evidence, Map panel, reports) shows Broken / Degraded / Unknown / Healthy like the rebuilt pages. Customer 360° old Telemetry and AWS tabs now open the V3 sections scoped to the customer. Splunk Health tab: the old verdict card that repeated the brief is hidden. Investigation page: the probable cause and Hypothesis panel in the purple hypothesis style. Telemetry gets Home's "Where the data stops" and "Signal pulse" panels (`PathView`, `Pulse` exported from `Home.tsx`) | **Server-tested**, 26 Nov, Dev 2 | Type check, 54/54 web tests, clean build OK. Server pass after pull: 42 deeper pages and tabs (Customer 360° tabs and both redirects, situation and alarm pages, Splunk Health and Performance tabs, all AWS Security sub-views, Recovery tests and plans, Operations templates, Accounts list, Resource 360° tabs, workflow editor, change form, Telemetry log types and quality, Ingestion detail and capacity, Connections tabs, Map architecture, KPIs, My account, Email sign-in, Lab): no crash, no console error, no undefined/NaN; old status tags draw the shapes (only "Low" info tags keep an icon, by design). Found and fixed: AWS Accounts access-check list ran 41 px past its panel; the investigation's "Suspected cause" box now in the hypothesis style. Known: the workflow editor page has no h1 |
| D4 | Owner's review fixes (26 Nov): Home count ring 88 px so "PROBLEMS" fits; Situations "Resolved" column puts the time and "verified" on their own lines (they wandered left and right); native dropdowns follow the theme including option group headings (were white in dark mode); **cards by default** on every cards/table page (Customers, Splunk, Telemetry sources, old Customers, Environments, Telemetry) — owner's standing preference; card grids fill the row (2 customers no longer leave a blank third); Telemetry matrix: filter chips instead of three boxes, the matrix keeps its own height and fills its column, longer column names, the legend as one row under it; charts rebuilt as HTML bars (`BandBars`, `DayBars` in `app/charts.tsx`, `app/page.tsx`) — the stretched-SVG bars were blurry (events per hour, Splunk errors, daily volume); old mini and AWS cost bar charts get crisp edges | **Built, to test on the server after pull**, 26 Nov, Dev 2 | Type check, 54/54 web tests, clean build OK |
| W1 | Write-action test on the server (owner chose "dry runs only"): **playbook dry run** (Source Not Reporting on a real Cedar case) replayed every step with live Splunk results, nothing saved; **AWS operation preview** (Add or change tags on opsx-splunk-02, test tag, Preview only) read AWS live and showed now / what will change / impact / risk / cost / approval, closed without submitting; the newest AWS operation is still 18 Nov, so nothing was created. Not run: workflow dry run (it stores a hidden dry-run record and an audit entry), real submits and approvals. Findings: R18 (attribution), Q7 (tags run without approval) | **Server-tested (dry runs)**, 26 Nov, Dev 2 | Browser on the server, read-only plus previews |
| P1 | **Phase 1, navigation architecture** (owner brief "New Development Goals", 28 Nov): audit of every route, sidebar entry, tab row, breadcrumb and contextual link → authoritative map `docs/rebuild/NAVIGATION_MAP.md`; **one navigation registry** `web/src/app/nav.ts` drives the sidebar, each page's one tab row (`ViewTabs` in `page.tsx`), the header breadcrumb (`crumbsFor`, `app/crumbs.tsx`, objects name themselves with `useCrumb`), search (`searchPages`) and old addresses (`REDIRECTS`, query string kept). Fixed duplicates: Delivery check (Problems + Telemetry → Telemetry), Baselines (Telemetry + Connections → Telemetry), Scheduled/Change history (sidebar entries → status filter on Change requests), three Access entries → Automation › Access with views, sidebar customer list (repeated the header switch) removed, AWS network map moved to Map › Topology › AWS network (`/topology/aws`; old links with focus/region redirect), page-kept tab lists and dead tab lists removed, seven in-page breadcrumbs with old names removed, old embedded top bars off outside `/classic`, What changed source filter in the address. 32 → 27 sidebar entries; nothing removed. Phases 2–5 recorded as planned (`PHASES_2_5.md`); Phase 6 postponed | `npx tsc --noEmit` clean; `npm test` 63/63 (16 new navigation tests: every route has a home, every entry and view has a route, no tab repeats the sidebar, redirects one step, breadcrumbs, search); `npm run build` ok | **Implemented**; browser check on the server pending (owner pulls) |
| P1b | Phase 1 server test (owner pulled `1273a2a`): 55 pages scanned (breadcrumb, active section, one tab row, no old top bar, no sideways scroll), 8 old addresses redirect with query kept, 7 object pages name themselves in the breadcrumb, tab/breadcrumb clicks keep customer and 7-day window, Back/Forward correct, phone 375 px no sideways scroll. Fixed: Delivery check keeps the Telemetry tab row; brief customer pickers (Telemetry Matrix/History, four Topology views) removed when a customer is chosen; first-load redirect race in `scope.tsx` (`/aws/topology` stayed put); phone breadcrumb stray separator | tsc clean; web 63/63; build ok | **Implemented**; fixes need one more server check |
| P2 | **Phase 2, Splunk Control Center** (ADR-0011): Control view on the Splunk environment page (`/infrastructure/:id?tab=control`): live service state + Splunk REST answer, version, start time, runs-as; Start / Restart / Stop through the **existing operations engine** (preview with state hash, policy default-deny, `ALWAYS_APPROVE` for stop/restart, production = critical: 2 approvers + MFA + approved change request, typed server name, one open operation per instance, operator executes, read-back verify: service state **and** REST, restart needs a new start time/PID, "unknown" when in doubt, crash resume); recent splunkd.log (engineer, audited, not stored); admin set-up (server + dedicated control connection + environment). Fixed server-side wrapper `deploy/splunk-control/opsx-splunkctl` (status/start/stop/restart/logs/uname only; docker/systemd/cli), SSM document `OpsX-SplunkControl`, SSH forced-command + sudoers line, runbook `docs/runbooks/splunk-control.md`. Records: Changes › Operations (renamed from AWS operations; one queue), Audit + Activity log (now with the customer), change request page "Operations under this change", situation page "Actions taken" (+ link to Splunk control with the situation). Migration `202612081000_splunk_control.sql` | server tsc clean, **561/561** (21 new: parsing, preconditions, policy/risk, verdicts, full run with fakes incl. moved target, stale preview, paused, not-sent vs unknown, resume); web tsc clean, 63/63, build ok; wrapper 29/29 (stub docker, injection refusals); migrations on a throwaway Postgres (51 files) + constraint checks | **Implemented**; not run against a real Splunk (needs the owner: Q9, set-up on a lab server) |
| P2b | Phase 2 server test (owner pulled `ad13b67`): Phase 1 fixes live. Owner feedback: "no button for start, stop, restart" on the Control tab (it only showed the set-up form). Fixed: the Control tab always shows Start / Restart / Stop (disabled, "Set up control first" until set up); buttons are named by action instead of "Preview". Found while checking: the policy API only knew AWS actions, so a policy ticking Splunk actions answered "Unknown action" (`8be5821`). Server check: Splunk 01 – Aster › Control shows the three disabled buttons on desktop and phone | server 561/561; web 63/63 + build | **Implemented**; policy-API fix not checked live (blocked by the permission check); real Splunk still not set up (Q9) |

**Rule for every milestone from now on (owner, 25 Nov 2026), "actions in place":**
- **Where an engineer meets a problem or a resource, OpsX offers the next action right there.** That covers Command Center, Investigations, Customer 360°, Resource 360°, Splunk and telemetry, and Infrastructure & Cloud. The actions are: run a playbook, start a workflow, request a change, or open the operation.
- **Each action:**
  - shows what it will do and what it will touch: customer, environment and resources;
  - offers a dry run or preview where the integration supports one;
  - goes through the existing approval and change-management controls;
  - is recorded in the activity log;
  - ends with recovery verified from fresh evidence.
- **Only real actions:** an action appears only where the integration and the user's permission really exist. Otherwise the page says why it isn't available.
- **Nothing bypasses** the operation engine, workflow approvals or change management.
- **No real AWS or Splunk change** during development without the owner's authorization.

### Milestone 1: shell, navigation, design system, Command Center

**Rebuilt:**
- **Design system:** Tailwind 4.3.5 and shadcn/ui (the same pinned versions as the earlier branch), on the OpsX palette and fonts, in dark and light themes.
- **Shell:**
  - The sidebar has the 8 workspaces, collapsible, with an icon-only mode and a phone sheet.
  - Counters for open alarms and changes waiting.
  - Customer quick links with their state.
  - A user menu with theme, account and sign-out.
  - The header shows the workspace and its question, the customer filter, the time window, the last check, Splunk reachability, refresh and search.
- **Command Center:** one queue with Splunk situations **and** AWS conditions, worst first. Around it:
  - figures for problems, telemetry, Splunk health, ingestion, AWS and changes waiting;
  - what changed;
  - ingestion against the allowance, with an estimate to midnight;
  - an AWS summary: figures, backups, alarms, cost and budget;
  - a customer matrix by area;
  - Splunk environments with CPU, memory and disk;
  - first-run steps.

**Improved compared with old OpsX:**
- **One home for Splunk and AWS.** The old Overview was Splunk only; AWS was on a separate page.
- **Clearer navigation.** 8 workspaces replace the 4 groups and 11 entries, and AWS recovery and operations sit with Backup and Changes.
- **The budget is judged correctly.** A budget already over its limit shows Broken.
- **A partial page says so.** The headline says "AWS still loading" until AWS has answered, so it never reads as complete too early.
- **Search finds more.** It now also finds area tabs: AWS explore, security and cost, scheduled changes, Workflow Studio areas.
- **Security fix.** Vite moved from 8.3.1 to 8.3.6, which fixes a high-severity advisory.

**Preserved:**
- Every old route, with the same addresses and the same role limits.
- Search (Ctrl K and "/").
- The customer filter, the time window and the "not used on this page" state.
- The refresh tick, the phone table labels, and every old page's tabs.

**Tested:**
- `web`: `tsc` and the build pass. Tests 19/19: 14 old, plus 5 new for the navigation model, `nav.test.ts`.
- `server`: 529/529 (unchanged).
- `npm audit`: web 0 vulnerabilities. Server: 2 high and 2 moderate remain, in its test tooling (vitest → vite), and they are already in `main`. `npm audit fix` crashes here (open issue R13).
- **Browser, on real lab data through the read-only proxy:**
  - Command Center at 1440 px, 960 px and 375 px, in dark and light;
  - Customers, Telemetry and AWS (old pages) inside the new shell, with their tabs;
  - no console errors;
  - every `/api` call returned 200;
  - no write request was sent.

**Found and fixed during the browser check:**
- **Security-policy errors from menus and the mobile sidebar.** The production policy (`style-src 'self'`, in `web/security-headers.conf`) blocks the `<style>` that modal menus inject to lock scrolling. The user menu and the mobile sidebar are now non-modal. The policy was not weakened. The test proxy sends the same policy, so this shows up in tests.
- **Header overlap at 375 px.** The new header could shrink and overlap an old page's tab row; it can't any more.
- **Account name doubled.** It read "AWS AWS lab"; now "AWS lab".
- **Over-limit budget shown green.** A budget over its limit now shows Broken.

**Not verified:**
- On the server: the build there, and a signed-in session using the new shell.
- The sidebar's keyboard-only use.
- Old pages other than Customers, Telemetry and AWS inside the new shell. They use the same mechanism, but haven't been looked at.

**Known open:**
- Telemetry counts differ between the Command Center and the Telemetry page: checks vs sources (R8, part 2). The labels were fixed in 2a.
- The old customer cards (14-day strip, licence) appear on Customers, not on the Command Center.

### Automation and operations (25 Nov)

**What already exists** (old OpsX, preserved on this branch; reviewed before any change):

| Area | Web | Server | API |
|---|---|---|---|
| Workflow Studio: builder, versions, publish and restore, runs, cancel | `pages/WorkflowStudio.tsx` (1,561), `WorkflowParts.tsx` (1,157) | `workflows/engine.ts`, `graph.ts`, `expressions.ts`, `targets.ts`, nodes `workflows/nodes/{core,data,loops,approval,aws,splunk,http,exec,code,opsx}.ts`; runner `workflow-runner.ts` | `workflows`, `workflows/:id/{publish,restore,status,runs,duplicate}`, `workflows/catalog`, `targets/preview`, `workflow-runs/:id`, `…/cancel` |
| Runs, approvals, command and API activity | `pages/WorkflowActivity.tsx` | `workflows/approvals.ts`, `approvals.controller.ts` | `workflow-approvals`, `…/:id/decide`, `workflow-activity` |
| Servers & access, allowed commands, API integrations | `pages/ServersAccess.tsx`, `AllowedCommands.tsx`, `ApiIntegrations.tsx` | `execution/*` (access, commands, adapters, http-api, packages) | `servers`, `execution-bindings`, `command-rules`, `integration-packages` |
| Playbooks (read-only investigation and dry run) | `pages/Playbooks.tsx` | `assurance/playbooks.ts`, `pipeline.ts` | `playbooks`, `playbooks/:id/dry-run`, `issues/:id/investigate` |
| AWS operations: catalog, preview, policies, approvals | `pages/AwsControl.tsx` | `operations/*`, sender `operator.ts` | `operations/{catalog,preview,policies,settings,connections}` |
| Change management | `pages/Change*.tsx` | `assurance/changes.controller.ts`, `change-*.ts` | `changes*` |
| Activity log (hash chain) | `pages/Activity.tsx` | `activity/*` | `activity*` |

**Done in this step:**
- **Two new workspaces in the navigation:**
  - **Automation Studio:** Workflows, Runs & approvals (with a live count of approvals waiting), Playbooks, Servers & access, Allowed commands, API integrations.
  - **Operations:** Change requests (with its count), Scheduled changes, AWS operations, Change history, Activity log.
  - Both sit right after Investigations. Every old address still works.
- **Command Center, "Automation & operations":**
  - Approvals waiting, changes waiting, workflows whose last run failed, and active workflows.
  - The 5 most recent runs with their state (dry runs labelled).
  - "Waiting for you": the approvals, each with workflow, reason, requester and expiry.
  - Shortcuts: new workflow, new change request, playbooks.
- **Read only:** this section reads `/workflows` and `/workflow-approvals`. It never starts, approves or cancels anything: each action opens its own page, where the roles and approvals apply.

**Next for automation:** milestones 3 to 5 above.

### Milestone 2a: Customers list and Customer 360°

`web/src/app/pages/Customers.tsx`. Old pages for comparison: `/classic/customers` and `/classic/customers/:id`.

**Rebuilt:**
- **Customers list.** Filter chips by state (with counts), search, sort (worst, ingestion, oldest evidence, name) and a cards/table switch. Each card shows:
  - the headline problem and the check segments;
  - three area states and the open alarms;
  - ingestion against the allowance and the 30-day health strip;
  - evidence age.
- **Add customer form** (leads and admins).
- **Customer 360° frame:**
  - the header shows state, Splunk, status with its meaning, owner and day start;
  - previous/next customer buttons, plus the `[` and `]` keys, which keep the open tab;
  - the tabs live in the URL (`?tab=`), so a tab can be shared and survives a reload.
- **Overview tab:**
  - 5 figures;
  - the data path (sources → Splunk → scheduled searches), each step with its state;
  - ingestion today: used, estimate to midnight, allowance and licence on one bar;
  - 30-day strips per area, Splunk servers, needs attention and recent activity;
  - "How this customer is checked", in 7 stages;
  - the expectations table, with condition and evidence kept separate.
- **Setup tab:** customer settings (status, day start) and the connections list are rebuilt. The baseline editor is the existing one.
- **Telemetry, Ingestion, Splunk, AWS, Topology and Evidence tabs:** the existing views inside the new frame, wrapped in `class="legacy"`. They get rebuilt in 2b and in their own workspaces.

**Improved:**
- **Counts now agree.** Open alarms are counted one way everywhere (the portfolio): the sidebar badge, the customer card, the customer table and the Command Center customer table. Before, a card said "2 · 3 broken" for a customer with 4 open alarms, 3 of them broken.
- **"Checks" vs "sources" is explicit.** The Command Center telemetry figure now says "checks" and explains that one source can have several. Before, it read as if it disagreed with the Telemetry page's source count.
- **Status is explained.** The header and settings say what each status means, e.g. "Live: alerts go out".

**Preserved:**
- The filters, sort, layout switch, the add form and its validation.
- The previous/next keys, the scope change when a customer is opened, every tab and its content, and the settings with their role limit.

**Tested:**
- tsc and build pass; web tests 19/19; npm audit 0.
- **Browser, on real lab data through the read-only proxy:**
  - Customers (cards) at 1440 px and 375 px;
  - Aster's Overview, Telemetry, Setup and Ingestion tabs;
  - the `]` key: Aster → Cedar, keeping the tab;
  - no console errors, no security-policy errors, no sideways scroll on phones;
  - no write was sent. The settings dropdowns were not changed, and the proxy would have blocked a write anyway.

**Not verified (2a):**
- The Splunk, AWS, Topology and Evidence tabs inside the new frame. They use the same mechanism, but I haven't looked at them.
- The table layout.
- Adding a customer and changing settings: both need write access, which the read-only proxy blocks by design. To verify on the server.

### Milestone 2b: Telemetry frame, Matrix, History, Volume & quality, Blind spots

The pages are in `web/src/app/pages/Telemetry.tsx`; the shared charts are in `web/src/app/charts.tsx` (`BandBars`, `LineChart`, `Legend`).
Old pages for comparison: `/classic/telemetry`, `/classic/telemetry/matrix`, `…/history`, `…/volume` and `…/blindspots`.

**Rebuilt:**
- **Telemetry frame:** one header and one set of tabs for every telemetry view. The tabs are Sources, Matrix, History, Volume & quality, Blind spots and Delivery check.
- **Matrix:**
  - Hosts × log types, with a sticky host column and vertical column names.
  - Focus cards (not reporting, can't evaluate, unchecked) that filter on click.
  - Search, index and role filters.
  - An inspector for a selected cell or a whole column, and a legend.
- **History:**
  - 5 figures and the observed interruptions, written as sentences.
  - A timeline grid with one row per source and one square per period, worst result shown. The legend keeps "no check result" apart from "can't evaluate".
  - It follows the header's time window.
- **Volume & quality:**
  - 4 figures.
  - Events-per-hour bars per source, with the normal band, alarm-below and above-double colours, and gaps for unmeasured hours.
  - Indexing-delay lines: p95 and median, with the allowed limit.
  - Parsing facts.
- **Blind spots:**
  - 4 categories, each with its count, why it matters, a "to restore visibility" fix with a link, and its items.
  - "Known, but not monitored" kept separate and not counted.
- **Sources:** the existing page, with its approve and exception actions, inside the new frame until 2c.

**Improved:**
- **Volume no longer contradicts itself.** The old Volume page counted a check that is still learning (Unknown) as "unusual". With real data, its headline said "1 source with unusual volume" while the card said "Not measured, within normal range". Now only Degraded or Broken counts as unusual.
- **Charts use the design system.** The same colours and legends in dark and light, gaps drawn as gaps, never as zero.
- **One telemetry header.** The time window and customer come from the shell header, and each view keeps its own customer selector as a fallback.

**Preserved:** every filter, focus, inspector, sentence, legend, link to source detail, and the "show all" toggle.

**Tested:**
- tsc and build pass; web tests 19/19; npm audit 0.
- Browser, on real lab data through the read-only proxy:
  - Matrix: Aster, 13 hosts × 22 log types; selecting a cell opens the inspector.
  - History: 24 h, and 7 d with 69 recovered interruptions from the 21–22 Nov outage, shown in the timeline grid.
  - Volume & quality: bars, the delay line and facts.
  - Blind spots: shows the real `license_read` permission gap on Splunk 01.
  - Sources inside the frame.
  - Phone width (375 px) with no page sideways scroll; the matrix scrolls inside its own card.
  - No console errors in a fresh tab.

**Known:**
- The matrix's index filter only appears when a customer has more than one index, as before.
- ~~The Sources page shows two headings until 2c~~: fixed in 2c.

### Milestone 2c: Telemetry Sources

The page is in `web/src/app/pages/TelemetrySources.tsx`. Old page for comparison: `/classic/telemetry`.

**Rebuilt:**
- **Headline:** the worst state first (not reporting, then late, then can't check, then missing log types), plus Export CSV.
- **"Approve only what you expect" note:** dismissible, remembered per browser.
- **Decisions panel:**
  - "Approve all" (leads only).
  - Per log-type approval across hosts.
  - A "review what will be approved" list.
  - Exceptions: pick, give a reason of at least 5 characters, then keep the device level or approve the exception. Exceptions are never part of "Approve all".
- **Views:** Sources, Expected log types and Volume & quality gaps, kept in the URL (`?view=`).
- **Sources view:**
  - 4 category cards (reporting, not reporting, missing log types, can't evaluate) that filter on click.
  - Cards or table: tables by default above 150 sources.
  - Cards are grouped by condition, customer, index or type. Each card has 3 facts, a 12-hour strip and a details link.
  - Table: search; condition, type, index and customer filters; 20 rows per page; a row opens a side panel with:
    - its condition and measurements;
    - an events chart;
    - the log types on that host;
    - its reporting gaps;
    - "Open the alarm", "Change limit" and "Source details".
- **Expected log types:**
  - Hosts needing attention first; healthy hosts and hosts that are learned but not watched are folded away.
  - Log-type chips with state and age. Clicking a chip opens the level/role editor.
- **Gaps:** a verdict and a limit bar per check, plus a Why link.

**Improved:**
- **No double heading.** One page header for Sources, with the telemetry tabs.
- **No security-policy problem.** The side panel is non-modal, so the strict policy doesn't block it. The old drawer was a hand-made overlay.
- **One look.** Charts, badges and tables use the design system.

**Preserved:**
- Every decision and its role limits: approve all and per log type for leads; exceptions for engineers and leads.
- The CSV export, category counts, group-by options and filters.
- The side panel's content, the level editor (the existing component, for now), and the event-driven rules.

**Tested:**
- tsc and build pass; web tests 19/19; npm audit 0.
- Browser, on real lab data through the read-only proxy:
  - all customers: "2 of 86 not reporting" (Cedar), 136 / 1 / 1 / 0 by category;
  - the decisions panel opened, showing 21 checks waiting and the per-type approve buttons. **No approve button was pressed.**
  - the table layout with 20 rows; a row's side panel for BGIST-L, with its events chart, log types and open gap;
  - Expected log types: 13 hosts; the gaps view;
  - no console errors and no security-policy errors.

**Not verified:**
- The decision buttons and "Change limit" save, because they write. They're the same API calls as before, but need checking on the server.
- Phone width for this page.

### Milestone 2d: Source detail and the limit editor

The pages are in `web/src/app/pages/SourceDetail.tsx` and `LevelSheet.tsx`. Old page for comparison: `/classic/telemetry/source/...`.

**Rebuilt:**
- **Source detail header:**
  - Type initial, name, worst state, customer link, Splunk and time zone.
  - Its own 6 h / 24 h / 7 d window.
  - URL tabs: Overview, Log types (hosts only), Reporting history, Volume & quality, Delivery, Alarms & evidence, Related.
  - The page answers its question in one sentence.
- **Overview:**
  - 4 or 5 figures: last event, expectation and level, log types arriving, evidence age, open alarms.
  - The expectations list, with proposed items shown as "waiting for approval, not judged".
  - The events chart against the usual band, and a compact hourly history.
- **Reporting history:** interruptions written as sentences, plus a check-by-check grid by hour.
- **Volume & quality:** the events chart, the checks, or links to the index that holds them.
- **Delivery:**
  - The bounded verification form, its result with a link to the signed record, and earlier verifications.
- **Alarms & evidence:** open and earlier alarms, and the latest evidence per check.
- **Related:** indexes, hosts and sourcetypes with their states, plus the Splunk environment and topology links.
- **Limit editor:** a non-modal side panel, used from Sources.
  - The level choices with their limits and hints, and the security/health role for log types.
  - A required reason, and a warning for "Not watched".
  - The versioned history: who, when and why.

**Improved:**
- **Same design as the other rebuilt pages.** Status badges, charts and the hourly grid.
- **The editor works with the strict security policy.** It's a non-modal panel; the old editor was a hand-made modal overlay.
- **The window choice sits next to the page it affects,** and the tabs are links you can share.

**Preserved:** every tab and its content, the `meaning()` sentence, the level choices and the role rules. The delivery check uses the same API call, with its 31-day limit.

**Tested:**
- tsc and build pass; web tests 19/19; npm audit 0.
- **Browser, on real lab data through the read-only proxy:**
  - Cedar's host BGIST-L: Overview with the chart and expectations, history over 7 days (20 recorded interruptions), alarms and evidence.
  - The limit editor, opened from Expected log types: levels, role, reason, history. **It was not saved.**
  - No console errors.
- **Real finding:** BGIST-L goes silent about every 16 minutes for about 18 minutes under a Critical (10-minute) level. That looks like its normal batch rhythm causing repeated alarms, so the exception decision on Sources is the right tool.

**Not verified:**
- Saving a level and running a delivery check: both write, so check them on the server.
- Phone width.

### Milestone 2e: Ingestion & licensing (overview, analysis, capacity)

The page is in `web/src/app/pages/Ingestion.tsx`; `Runway` moved to `app/charts.tsx`, which both pages use. Old pages for comparison: `/classic/ingestion` and `/classic/ingestion/capacity`.

**Rebuilt:**
- **Ingestion frame:** header and tabs (All customers, Customer detail, Capacity warnings).
- **All customers:**
  - The headline: over, may pass, unusual, or within limits.
  - "Today across customers", closest to its allowance first, one row per allowance:
    - a runway bar (used, estimate, allowance) and the share used;
    - the end-of-day estimate and when the allowance would be passed;
    - a 30-day spark, and a link to the analysis.
  - Splunk licence capacity, folded away, kept separate from allowances.
- **Allowance analysis** (one customer, or a single allowance):
  - 4 figures: used, estimate by midnight, allowance, licence.
  - The runway bar and a one-sentence action.
  - A 30-day bar chart against the allowance, with today's estimate.
  - "Compared with usual".
  - Today hour by hour as a running total, with the estimate to midnight and the allowance line.
  - Top contributors by sourcetype or host, against yesterday.
  - "How the estimate is made".
  - With several allowances: a picker and a searchable table, 15 rows per page.
- **Capacity warnings:**
  - 3 figures: allowances passing, licences over 80%, disks near Splunk's floor.
  - The same three panels as before, each saying when there isn't enough history to estimate.
- **Customer 360° ingestion tab:** the same analysis in compact form, with a picker. It replaces the old embedded page.

**Improved:** one design and one chart set, and the two limits kept visibly apart. The capacity page now leads with the three counts.

**Preserved:** every number, estimate rule, sentence, picker and table. The 4-hour rule and the confidence levels are unchanged.

**Tested:**
- tsc and build pass; web tests 19/19; npm audit 0.
- **Browser, on real lab data through the read-only proxy:**
  - All customers: Cedar at 64% and Aster at 60%, both may pass.
  - Aster's analysis: the hourly running total with the estimate, contributors (`osquery:results` 38%), and how the estimate is made.
  - Capacity: 1 warning; the licence shows "not readable" (R10); the disk trend.
  - Cedar's Customer 360° ingestion tab.
  - No console errors in a fresh tab.
- **Real finding:** Cedar's 35 MiB daily allowance was passed on 16 of the last 30 days, with about 62 MiB a day. The allowance looks too low for what Cedar sends. This is the owner's decision.

**Not verified:**
- Phone width.
- The "Customer detail" tab: that is still the old page, rebuilt in 2f.

### 3c · Delivery check (25 Nov)

**Rebuilt** (`/telemetry/delivery`, `app/pages/Delivery.tsx`; old page at `/classic/telemetry/delivery`), inside the
Investigations frame:
- Form: customer (when no header filter), source type with counts, source, from/to in the customer's time zone.
  Engineers and up run it; others see why they can't.
- Proof: status (delivered, arrived late, missing, nothing received), verdict, five figures (happened, received,
  arrived late, missing even now, indexing delay), the event bars with hover tooltips (received, late, missing;
  hatched = older than the index keeps, never zero), late periods, gaps, what OpsX recorded at the time, the server,
  SHA-256 fingerprint (intact or changed), the Ed25519 signature (valid or not), the searches (folded), CSV, print,
  and the signed proof file.
- Recent checks: open any one again (re-checks its fingerprint).

**Preserved:** the same APIs, the time-zone conversion, the 96-bar grouping, every sentence that carries meaning.

**Tested:** clean build OK, web tests 20/20; browser on real lab data after the owner signed in again: the form,
recent checks, and stored proof DC-0009 (750 events, delivered). Running a new check (a write) not tried.

### 5b · Change detail, form, decide; temporary sign-in switch (25 Nov)

**5b**: `/changes/:id`, `/changes/new`, `/changes/:id/edit` and `/changes/decide/:token` open inside the V3 Operations
frame (breadcrumb, Operations tabs, the old top bar switched off), through `ChangeShell` in `app/pages/Operations.tsx`.
Their content is still the existing pages (5b-2 rebuilds it). Old pages at `/classic/changes/...`.

**Temporary sign-in switch** (owner, 25 Nov: "it wastes my time while we are fixing; I'll take it back later"):
- Server setting `OPSX_DEV_AUTO_LOGIN=<e-mail of an existing, enabled user>` in `deploy/.env`. Empty or absent: normal
  sign-in. Set: every request without a session acts as that user; roles, approvals ("nobody approves their own
  request") and the audit log work as before, under that user's name. No password, no MFA.
- Refused (and logged) unless `OPSX_BIND` is 127.0.0.1, so it only applies through the SSH tunnel.
- While it's on, the API logs a warning and every page shows a banner naming the user.
- Code: `server/src/auth/dev-login.ts` (+ test), two lines in `server/src/auth/guard.ts`, `devAutoLogin` in `/auth/me`,
  the banner in `web/src/app/AppShell.tsx`, two lines in `deploy/docker-compose.yml`. Removal: OPEN_ISSUES R14.

**Tested:** server build OK, server tests 529/529 plus the 3 switch tests; web clean build OK, web tests 20/20;
browser: CHG-002 detail and the new-change form in the frame, no console errors. The switch itself is not tested on
the server yet (the owner turns it on there).

### 5a · Operations: change lists and activity log (25 Nov)

**Rebuilt** (`app/pages/Operations.tsx`; old pages at `/classic/changes`, `/classic/changes/scheduled`,
`/classic/changes/history`, `/classic/activity`):
- **Operations frame**: Change requests, Scheduled changes, AWS operations, Change history, Activity log; "New change
  request" for everyone but viewers.
- **Change requests**: 4 figures (waiting for your decision, your drafts and returned, approved not yet done, waiting
  for verification), your drafts with Continue / Change and resubmit, and the waiting list.
- **Scheduled changes**: 4 figures (no window yet, scheduled, in the window now, to verify) and the open list.
- **Change history**: submitted-from/to range, CSV download, status / customer / risk filters and search, retention.
- One table for all three: number and title, targets and customer, status, type and risk, window, who and when.
- **Activity log**: what this log can and can't see (existing strip), search, period, kind, result, approval, who,
  account, Region, customer and resource filters, 3 figures (records shown, failed, AWS calls with no approved change,
  never called "unauthorized"), the day-grouped timeline, older activity, the event detail (existing drawer), CSV and
  JSON export.

**Tested:** clean build OK, web tests 20/20; browser on real lab data: nothing waiting, history with 2 changes
(CHG-002 closed, high-risk upgrade), activity log 69 records in 7 days, 3 failed, 4 AWS calls with no approved change.
No console errors. Not tried: retention change (admin write).

### 4e · AWS security, cost, accounts, recovery, operations (25 Nov)

**Rebuilt** (`app/pages/Aws.tsx`; every AWS section now goes through the V3 AWS frame; old pages at `/classic/aws/:tab`):
- **Security**: account picker, which security sources OpsX could read (complete, partial, no permission, not
  enabled), 4 figures (exposure indicators, AWS findings, identities, audit logging; each opens its view), and the
  seven views as tabs in the address (`?view=`). The title never turns an unread source into zero: "AWS findings
  unknown" when the finding services can't be read. The seven views are the existing components, embedded.
- **Cost, Recovery**: the existing views inside the frame (cost connection, doctor, breakdown, increases, reconcile;
  protection, restore tests, recovery plans).
- **Accounts & Regions**: Regions map / Accounts & access as tabs in the address; opens even with no account, since
  it's where one is connected.
- **AWS operations**: Operations queue / Templates & migration as tabs (`?area=`).
- The eyebrow follows the workspace: Recovery under Backup & Recovery, AWS operations under Operations.

**Tested:** clean build OK, web tests 20/20; browser on real lab data: security (7 high exposure indicators, AWS
findings unknown, no audit trail, root MFA off), cost ($118.34 used, all covered by credits, budget 118% before
credits), Regions map, operations queue empty, recovery (2 volumes without a backup). No console errors.

### 4d · AWS Resource 360° and investigation (25 Nov)

**Rebuilt** (`app/pages/AwsResource.tsx`; old pages at `/classic/aws/resource/:rowId`, `/classic/aws/investigate/:id`):
- **Resource 360°**: breadcrumb, header (type, size, zone, account; health badge, ID, last read, customer, whether
  OpsX monitors it), 6 tiles (state with its source, placement, private IP, volumes, alarms, open problems), the
  customer-filter and unread-parts warnings, and one tab bar: Workspace, then the evidence views (Summary, Network,
  Storage, Security & IAM, Health & metrics, Cost, Activity, Dependencies, Manage). Old `?mode=evidence` and `?view=`
  links still land on the right view.
- The workspace (relationship canvas, inspector, health charts, changes, cost, operate) and the evidence panels are the
  existing components; the workspace now has a `bare` mode without its own title. Operations keep their preview and
  approval flow unchanged.
- **Investigation**: finding (severity, certainty, account, source), step links, impact (network path, affected,
  causes), evidence (what AWS proves / what OpsX can't confirm, all records), act (the existing next steps), verify
  (re-check).

**Tested:** clean build OK, web tests 20/20; browser on real lab data: opsx-splunk-02 workspace and network evidence,
the "SSH (22) open to the internet on 3 instances" investigation. No console errors. Not tried: Stop, Reboot, Create
image and the next steps (they open operation previews).

**Seen in the data:** opsx-splunk-02 is attributed to Aster Finance (the AWS account's customer) while OpsX monitors
it as Splunk-02 – Cedar. Account-level attribution can't tell the two customers apart; a tag rule would.

### 4c · AWS command center and explore (25 Nov)

**Rebuilt** (`app/pages/Aws.tsx`; `/aws` and `/aws/:tab` go through `AwsSection`; old pages at `/classic/aws` and
`/classic/aws/:tab`):
- **AWS frame**: header and the seven AWS section tabs. Security, Cost, Recovery, Operations and Accounts still open the
  existing pages (their own milestones: 4e and 7).
- **Command Center** (`/aws`): account picker, account line (ID, Regions, last read, visible checks, collector and
  shared-account warnings), 4 figures (situations, instances running, proven recoverable, spend this month), the most
  urgent situation (flags, why, what it touches: network path, affected resources or refused checks; what OpsX can't
  confirm; next actions; the investigation), other situations as tiles, and four panels: spend (bars with AWS
  estimates marked, budget with forecast mark, biggest services), availability, recovery, what changed.
  "Not attributed to this customer" when the header's customer doesn't own the account.
- **Explore** (`/aws/explore`, `?view=`): Compute health (3 figures, one card per instance with AWS state and status
  checks, CPU, network), Storage (4 figures, searchable volume table), Alarms (3 figures, searchable table, unread
  Regions named). Inventory, Map (the interactive AWS diagram) and Changes are the existing views inside the frame.

**Tested:** clean build OK, web tests 20/20; browser on real lab data: 5 situations (lead: SSH open to the internet on
3 instances, with its network path), $118.34 spent, 3 instances running with checks passed, 3 volumes, no alarms
read, inventory 78 resources. No console errors. Not tried: the next-action buttons (they open operation previews).

### 4b · Topology (25 Nov)

**Rebuilt** (`app/pages/Topology.tsx`; old views at `/classic/topology`, `/classic/topology/architecture`, `/flow`,
`/impact`, `/relationships` under `/classic`):
- One frame with five tabs and a customer picker (link, then header filter, then the only customer).
- **Fleet**: 3 figures (customers, Splunk environments, resources with a problem), toolbar (search, type, problems
  only, link controls, shared component, save/reset layout), the canvas, and a side inspector.
- **Architecture** (also the Customer 360° topology tab): architecture or impact mode on the same diagram, show all
  hosts, add component, link, layout; status line says what is being linked or what an impact reaches.
- **Telemetry flow**: the logical view, groups that open to hosts, inspector.
- **Impact**: start from an open problem; 3 figures (confirmed, may be affected, evidence says fine), the impact
  diagram with its key, inspector.
- **Dependencies**: searchable resource list, the relied-on / relies-on diagram, evidence, and relationships by type.
- The canvas, the resource detail (`NodePanel`) and the add form (`NodeForm`) are the existing components; the
  canvas keeps the hover cards, lit paths, zoom and fit from milestone M.

**Tested:** clean build OK, web tests 20/20; browser on real lab data (Cedar): fleet, architecture with hover card
(Splunk-02, 6 connected resources lit), dependencies of opsx_customer02, telemetry flow with the inspector, impact
of the Splunk-02 health problem (1 confirmed, 3 fine), Customer 360° topology tab. No console errors. Not tried:
add component, link, save layout (writes).

### 4a-2 · Splunk performance, diagnostics, searches, forwarders (25 Nov)

**Rebuilt** (`app/pages/SplunkOps.tsx`, in the Splunk frame; old pages at `/classic/splunk/performance`,
`/classic/splunk/diagnostics`, `/classic/splunk/searches`, `/classic/splunk/forwarders`):
- **Server performance**: 3 figures (healthy, low on disk, no readings), server table with CPU and memory meters and
  disk free, and a side panel per server (health, hosts, every disk with its meter, links to the why page, the map
  and a change request).
- **Diagnostics**: server, range (presets or 1–30 days), 4 figures, errors per period (bars with tooltips), where the
  problems come from (selectable areas), patterns worth a look (top 10, show all), folded away (other warnings,
  known noise), and the real lines in a non-modal side panel (level, text filter, full line, copy, 100 more).
- **Scheduled searches**: 4 figures, each scheduler, searches waiting for approval (leads approve, one audited
  request each), approved searches worst first with search, and the readable-but-not-watched ones with the reason.
- **Forwarders**: 3 figures, searchable table with the check result; an empty list says none were reported.

**Tested:** clean build OK, web tests 20/20; browser on real lab data (Cedar scope): Splunk-02 – Cedar degraded (disk
space yellow), diagnostics 24 error lines / 2 patterns worth a look, the lines panel, 3 approved searches healthy,
no forwarders reported. No console errors. Not tried: approving searches (write).

### 4a-1 · Splunk environments and environment detail (25 Nov)

**Rebuilt** (`app/pages/Splunk.tsx`; old pages at `/classic/splunk` and `/classic/infrastructure/:id`):
- **Environments** (`/splunk`): Splunk frame with its five tabs; 4 figures (reachable, Splunk health warnings,
  servers near a limit, scheduler falling behind); filter, search, cards or table. Each card: connection, the
  one-sentence meaning, application and server judged apart, CPU / memory / disk meters, scheduler, red and yellow
  features in plain words, last read.
- **Environment** (`/infrastructure/:id`): URL tabs (`?tab=`, old `?view=` still works). Overview: what OpsX reads
  (application, server, open problems, last read, features) and one card each for performance, diagnostics,
  scheduled searches, forwarders and problems. Performance: verdict, three figures, what OpsX found, a line chart
  with crosshair (CPU, memory or disk; 6 h, 24 h, 7 d; gaps for missing readings; 90% or Splunk's 5 GB line), the
  disk estimate, top disk users or top processes, and what OpsX checked. Health & queues: the existing view.
- **Customer 360° · Splunk tab** uses the same overview.

**Tested:** clean build OK, web tests 20/20; browser on real lab data: environments (2 of 2 need attention: low disk
space warnings), Splunk-02 – Cedar overview and performance (18.5 GB free, indexes by size), Cedar's Splunk tab. No
console errors. Tab bars scroll sideways on narrow screens without a scrollbar.

### 3a–b · Investigations (25 Nov)

Owner's choice: a plain rebuild of Investigations, without the workflow actions planned earlier.

**Rebuilt** (old pages kept under `/classic/issues`, `/classic/issues/situations`, `/classic/issues/situations/:id`,
`/classic/issues/:id`):
- **Open alarms** (`/issues`, `app/pages/Investigations.tsx`): 4 figures (active, with the open alarm count the
  sidebar shows; not taken yet; recovering; median to verified recovery), state filter with counts, condition, area
  (now including AWS Operations), engineer and search (also by S-number). One card per problem: probable or
  confirmed cause, open for, alarms, may be affected, recovery meter, the alarms folded out, Investigate.
- **Situations & maintenance** (`/issues/situations`): 3 figures, open situations table, resolved in 7 days with
  "verified" / "not a verified recovery" and the confirmed-cause picker, maintenance windows (start, end now).
- **Situation detail** (`/issues/situations/:id`, `app/pages/InvestigationDetail.tsx`): the five views are URL tabs
  (`?tab=`, old `?view=` links still work): Understand (four questions and "Work on it": acknowledge, assign, merge,
  notes, confirmed cause after recovery), Evidence (events chart, evidence lanes, alarms with split), Investigate
  (findings that fold out to the detail and query, hypothesis, unknowns, known problems, changes, timeline), Impact
  (cause map or causal chain, impact panel), Recovery (meter, four stages, before/after). CSV and print kept.
- **Alarm (Why) page** (`/issues/:id`): verdict, measured facts, the limit bar with the approved limit marked,
  probable cause, situation link, actions (open situation, acknowledge, request a change, see the impact), what
  OpsX checked (re-run), expected vs observed, impact, timeline, next checks, cause map.
- The evidence lanes, before/after, events chart, impact panel, cause map, "seen before" and the cause form are the
  existing components, embedded.

**Tested:** clean build OK, web tests 20/20; browser on real lab data (read only, no write pressed): open alarms
(5 problems, 7 alarms), situations (5 open), Cedar's "2 sources stopped together" in all views, an alarm page
(stream:arp silent 14 of 10 min). No console errors.

**Not verified:** acknowledge, assign, merge, split, notes, cause, maintenance and re-run (writes); phone width.

### P0 · Numbers you can trust (25 Nov, Developer 2)

Problem (UX plan §2.1): the same moment showed "13 problems" (Command Center), "2 active problems" (Open alarms),
"5 situations" (AWS), "3 open" (customer card) and Broken telemetry next to "All 43 sources reporting". Causes found in code:
- Four units were all called problems: alarms (sidebar badge, header picker, customer card: `issues` rows), situations
  only (Command Center queue: ungrouped alarms missing), situations + ungrouped alarms (Open alarms page), and AWS
  conditions **including hygiene rules** (Command Center; the AWS page leaves hygiene out: that was most of 13 vs 5).
- With a customer chosen, shared Splunk problems and the shared AWS account's conditions were added to the customer's
  count with no label (`aws/command-center` already returned `scope.shared`; the page ignored it).
- The Telemetry headline only looked at silence and log-type checks; the customer's Telemetry state is the worst of
  every telemetry check, including volume, quality and forwarders.

Fix (web only; same APIs, read only):
- `web/src/app/problems.ts`: the one definition (`PROBLEM_DEFINITION`): a problem is a situation or an ungrouped open
  alarm; open = active or recovering (recovering is not verified); shared problems are never one customer's; AWS root
  causes are problems, hygiene rules are findings; `telemetryHeadline` agrees with the customer's state.
- `web/src/app/problems-context.tsx`: one read of `/situations` + `/issues` for the whole app (every minute and on
  refresh), so the sidebar badge, header picker, sidebar customer badges, customer cards and table, Customer 360°,
  Command Center and Open alarms show the same numbers at the same time.
- Every changed figure says what it counts (hover: the definition), its scope (customer's own / all customers / shared,
  listed and marked "Shared" but not counted) and when it was read.
- Tests: `web/src/app/problems.test.ts` (10 cases: grouping, recovering stays open, resolved not counted, shared never a
  customer's, AWS hygiene apart, shared AWS account, the Telemetry headline contradiction).

Kept: every link, filter and state of these pages; the Situations page; the AWS page's own figures. Not changed: the
server's `/portfolio` and `/overview` still count alarms (old pages and `opsxctl` use them); see OPEN_ISSUES R15.

**Second pass after the real-data check (same day):**
- OpsX's own AWS alarms (status, CloudWatch alarm, finding, unreadable, budget) are the same facts the AWS command
  center groups by root cause; the lab's budget was counted twice and labelled "Shared Splunk". Rule now: AWS is
  counted once, as AWS conditions, a separate figure never added to a customer's problem count; AWS alarms stay listed
  on Open alarms with an "AWS" mark and "AWS account" (`Problem.source`, `splitOpen().aws`, `openCount`).
- Open alarms' state toggle shows "counted + listed" (e.g. "Active (1 + 1)"), so it matches the figures.
- "Verified recoveries in 7 days" came from a 7-day activity list the server caps at 60 events (31 for All but 46 for
  Aster); it now says "at least" when the list is full.
- `agoText()` in `app/status.tsx`: 49 places in V3 pages read "now ago" or "never ago"; now "just now" / "5 min ago".
- Topology hover card stays inside the visible part of the window when the canvas runs past the bottom edge.

**Browser check, real lab data, read-only proxy (25 Nov):**

| Screen | Before | After |
|---|---|---|
| Command Center, All customers | "13 problems need you" (2 Splunk + 11 AWS) | "3 problems need you · 5 AWS conditions"; AWS figure 5 = AWS page; "6 configuration findings" named apart |
| Header picker | Aster · 1, Cedar · 4 (alarms) | Aster · 1, Cedar · 2 (problems) |
| Command Center, Aster | 13 | "1 problem for Aster Finance · 5 AWS conditions"; AWS rows say "Aster Finance's account" |
| Open alarms, Aster | "2 active problems" | "1 problem open for Aster Finance"; AWS budget listed with "AWS", not counted |
| Customer cards | Cedar 4, Aster 1 "open alarms" | Cedar 2 (1 broken), Aster 1 "open problems" |
| Telemetry, Cedar | "All 43 sources reporting" next to Broken | "2 of 43 not reporting" with scope and check time |
| Topology › Telemetry flow, Cedar | moving dash on hover | still line; card lists "← from 17 hosts · Arriving", "→ stored on Splunk-02 · seen in data" |

Also checked: light theme at 375 px (no page overflow), dark theme at desktop, no console errors, every API call a GET
with 200. Not checked: half-screen width, keyboard-only pass, reduced motion, signed-out and denied states.

### P1a · Customer and time window in the address (25 Nov, Developer 2)

Problem: the header's customer lived in browser storage and the time window in memory. Back and Forward didn't undo a
choice, a reload reset the window to 24 h, and a copied link opened with the receiver's own customer. The Activity log
showed the header's customer but ignored it.

Change (`web/src/scope-url.ts`, `web/src/scope.tsx`):
- Every page address carries `?customer=<id>` (or `customer=all`) and `?hours=6|24|168`. A bare address is filled in
  from the current choice by replacing the entry (no extra Back step).
- A person's choice in the header (customer, window, the customer-page picker, Ingestion's "Days & hours") is a new
  history entry; a page syncing itself (opening a customer page) replaces it.
- Browser storage still remembers the customer for a visit that starts without one.
- A `customer` value that isn't an id is ignored and replaced; only ids reach the API.
- Pages that read `?customer=` (Topology, Reports, Activity log, old and V3) use `customerParam`, so `all` means none.
  The Activity log now follows the header's customer; "Clear filters" keeps it (it is the app-wide choice).
- Customer page: while the next customer loads it shows loading, not the previous customer's name under the new one's
  state (seen for about 2 s on the lab).

Kept: every existing `?customer=` link (customer cards, topology, delivery), the per-page "not used here" controls, the
remembered customer. Tests: `web/src/scope-url.test.ts` (6 cases).

Browser check (real lab data): `/` filled to `?customer=all&hours=24`; 6 h → Aster → a plain link to `/telemetry` kept
both; Back three times restored Aster/6 h, All/6 h, All/24 h with the right headlines; Forward redid it; a shared link
with Cedar and 7 d reloaded as Cedar and 7 d; the customer-page picker moved to Aster in one step and Back returned to
Cedar; `customer=<script>` was replaced by the real id. No console errors.

### P2a · Long lists (25 Nov, Developer 2)

Problem (UX plan §2.3): the Audit log drew all 500 entries at once (22,961 px) with long JSON wrapping every row;
What changed drew every event (about 6,000 px a day); no column sorted; times had no zone.

Shared building block (`web/src/app/table.tsx`, rules in `table-logic.ts`, tests `table-logic.test.ts`, 7 cases):
- `useTable`: sort and 50-row pages; a filter or search goes back to page 1; the page is clamped when the list shrinks.
- `SortHead`: a real button in the header with `aria-sort`; the first click uses the column's natural direction (times:
  newest first). Missing values always sort last (a dash is not a zero); text sorts case-insensitively and numerically.
- `Pager`: "1–50 of 500 entries", Previous / Next (disabled at the ends), back to the top of the page on change.
- `CopyId` (copy an ID, says "copied") and `localZone()` ("Times in Asia/Bahrain") for the next tables.

Applied: Audit log (Time, Who, Action sort; long detail clipped to one line with "more"/"less"); What changed (50
events a page; a day split over pages says "50 of 200 events on this page").

Browser check (real lab data): Audit log 2,363 px (was 22,961), sort both ways, page 2 shows 51–100, detail expands,
no page overflow at 375 px (the table scrolls in its own box); What changed 7 days: "1–50 of 200 events".

Second batch (same day):
- Change requests / scheduled / history: 50 a page, newest submitted first; number, status, window and submitted time
  sort; time-zone note. (2 changes on the lab: one page, sort checked.)
- Telemetry Sources table: its own paging moved onto the shared block; every column sorts (worst condition first by
  default); each row says when it was last checked ("1–20 of 138 sources" on the lab).
- Activity log keeps its server paging ("Show older activity"). Its "Failed" and "AWS calls with no approved change"
  counted only the loaded records without saying so; while older records remain they now read "3+" with "among the
  N loaded". Time-zone note added. `customer=all` is never sent to `/api/activity` (checked in the network log).

### I1 · Problem side panel (25 Nov, Developer 2)

Problem: every problem card opened its full page, so going through the queue meant leaving it and coming back each
time. Pattern kept from research (UX plan §7c): select in the queue, read the detail in a side panel, select the next.

Change:
- `web/src/app/panel.tsx` `SidePanel`: non-modal (the CSP blocks a modal sheet's scroll lock), stays open while you
  click the list behind it, closes with ✕, Escape or Back; resizable by dragging its left edge or with the arrow keys
  on it (`role="separator"`), width remembered per browser; full width on a phone. Reusable for other lists and maps.
- `web/src/app/pages/ProblemPanel.tsx`: what happened, check and times; expected vs observed (limit, last event seen,
  first failed check, in the customer's zone); where (customer, Splunk, checked item with copy); probable cause marked
  as a hypothesis, with OpsX's next checks; who may be affected; recent change requests (or "none recorded; changes
  outside OpsX can't show here"); the alarms inside; how recovery is verified (n of N healthy checks). Read only:
  `GET /api/issues/:id` for the root alarm (`Problem.rootAlarmId`). Acknowledge, assign and confirm-cause stay on the
  full page with their role checks and audit; the panel says so and links there, and to the impact map.
- Open alarms: the card title and a "Details" button open the panel (`?open=<problem>` in the address: opening adds a
  Back step, switching doesn't, Back closes); "Investigate" still opens the full page; a stale `?open=` link says the
  problem isn't in the list.

Browser check (real lab data): opened "3 sources stopped together" (expected 10 min of silence allowed; last event
10:17; first failed check 10:30, UTC), switched to "Splunk health · Splunk-02" with the panel open, Back closed it,
Escape closed it, arrow key widened it 520 → 544 px, a shared `?open=` link on a phone opened it full width. No
console errors from the app (only tunnel hiccups).

Second step (same day):
- Command Center "Needs attention": a problem row opens the same panel (`?open=`, Back closes it); AWS rows still
  open their AWS page. Rows keep the linked hover with the customer table.
- Topology (Architecture, Fleet, Telemetry flow, Dependencies): the selected resource's detail was beside the map only
  from 1280 px; below that it dropped under the diagram, out of sight. Under 1280 px it now opens in the side panel
  over the map (`app/pages/Topology.tsx` `Inspector`). Checked on Cedar's architecture at 949 px: Splunk-02 selected
  by keyboard (Enter), panel open beside the map, the broken host's hop drawn red dotted.

Third step (same day): **related infrastructure in the problem panel.** A small map of what the problem touches,
from the same topology model and impact read as the Impact page (`GET /api/topology/customers/:id`,
`/impact?issue=`; `impactDrawing` reused): the start, confirmed problems, what may be affected and what evidence says
is fine, with counts, "follows recorded and observed links only", and "Full impact map". Shared and AWS-account
problems say why they have no customer map. The small map leaves the mouse wheel to the panel (new `Canvas`
`wheelZoom={false}`; zoom stays on its buttons and +/− keys). Checked on Cedar's "sources stopped together": index
(start), Splunk-02 (confirmed), 52 may be affected, 17 fine; wheel over the map scrolled the panel, zoom unchanged.

### P2b · Quiet headers (25 Nov, Developer 2)

Problem (UX plan §2.3): every page opened with eyebrow, big title, long sentence, tabs, then 4–7 figure cards, often
all zero; content started far down.

Change (`web/src/app/page.tsx`, every V3 page at once):
- `PageHeader`: the eyebrow is no longer drawn (the shell header names the workspace, the tabs name the view); the
  title is one size smaller; the subtitle shows one line, and "More"/"Less" opens the rest in place only when it is
  cut (inline, never a floating box, so nothing is clipped at a screen edge). Subtitles written for P0 put scope and
  freshness first, so they stay visible.
- `ZeroOr`: a figure row whose values are all real zeros becomes one line ("Nothing waits: …"); an unknown value (null)
  keeps the full row. Used on Change requests, Scheduled changes and Runs & approvals.
- Telemetry Sources: the title counts sources (86) and the cards counted checks (138) without saying so. The subtitle
  now says "(86 sources, 138 checks)" and each card "of 138 checks".

Measured on the lab: Command Center header 145 → 86 px, content 59 px higher; Change requests and Runs & approvals
show one line instead of four zeros.

### Q1 · Accessibility and width passes (25 Nov, Developer 2)

Real lab data, read-only proxy.
- **Keyboard only:** Tab order on Open alarms is logical (sidebar, header picker and window, tabs, state filter,
  filters, then each card's title, alarms, Details, Investigate); every stop shows focus. Found and fixed:
  - No way past the sidebar and header (23 stops before the page): a "Skip to content" link is now the first stop
    (`app/AppShell.tsx`; `main#main`), two keystrokes reach the page's tabs, the address doesn't change.
  - Opening the side panel put focus on its resize handle; it now goes to the panel title, Tab reaches "Open the full
    investigation" (`app/panel.tsx`).
  - Closing it (Escape) left focus on the removed panel, losing the place in the list; focus now returns to the last
    thing used outside the panel (the card or row that opened it, or the next one chosen while it was open).
  - Sort headers are buttons with `aria-sort`; pager buttons are disabled at the ends; the panel's resize handle takes
    arrow keys.
- **Reduced motion:** the global rule (`app/app.css`, `@media (prefers-reduced-motion: reduce)`, `!important`, so it
  wins over every layer) stops all CSS animation and transition, which covers the side panel's slide, the map's glide
  and pulse and every V3 fade; script motion checks the same setting (`app/motion.ts`). The new work adds no script
  animation and removed the moving dash. The browser pane can't emulate the setting, so this is a code check
  (confidence MEDIUM).
- **Half-screen (960 px):** no page overflow on Command Center, Customers, Telemetry, Audit log, What changed, change
  history, Activity log and Telemetry flow; tables and maps scroll in their own boxes; topology detail opens in the side
  panel under 1280 px (I1). Earlier: phone width (375 px) on Command Center, Audit log and the panel; light theme at
  375 px.

### T1 · Topology data trust (25 Nov, Developer 2)

- **No traffic claims:** the lit path on hover was a moving dash, and the AWS diagram animated lit relationships. OpsX
  measures no traffic on a link, so both are now still, stronger lines (`console/console.css`, `pages/AwsTopology.tsx`).
- **Folded groups:** a box like "12 hosts" was drawn Healthy whenever no member was Unknown, even with broken hosts
  folded inside (always in Telemetry flow, past 8 problem hosts in Architecture). It now takes the worst member's state;
  a member with no result makes it "not checked", never Healthy (`topology/model.ts` `worstState`).
- **Hop delivery state:** a source → index/Splunk link shows late (amber dashes), not arriving (red dots) or can't be
  verified (grey dots), from the sending host's own checks, the only links a check measures (`hopState`). Every other
  link keeps no health. Legend updated; the link's tooltip names both ends, how OpsX knows it, and the state.
- **Hover card:** lists the box's direct connections with direction and evidence (checked, seen in data, recorded by a
  person) or delivery state; it scrolls inside short diagrams.
- Tests: `web/src/topology/model.test.ts` (7 cases).

### M · Interaction and motion (25 Nov)

Owner's requirement: the platform should feel interactive and smooth, with motion that explains, never decorates.

**Shared (every V3 page gets it):**
- **Motion tokens** in `app/app.css`: `--dur-1` 120 ms (hover, press), `--dur-2` 200 ms (open, close, page), `--dur-3`
  420 ms (charts growing in), `--ease-out`. Classes `v3-grow-x`, `v3-grow-y`, `v3-fade`, `v3-delayed`.
- **Reduced motion:** one rule in the first CSS layer turns every animation and transition off when the system asks
  for reduced motion (`app/app.css`); script motion checks it too (`app/motion.ts`).
- **Page and tab change:** a 200 ms fade and lift of the content area (`useEnter`, Web Animations API, CSP-safe), not
  on first load and not when only a filter changes.
- **Expandable sections** (sidebar groups, every Collapsible) open and close with height animation.
- **Feedback:** buttons press (scale 0.97), KPI and customer cards lift on hover, tab underlines preview on hover,
  "more" arrows nudge, skeletons appear only after 150 ms (no flash on fast loads), error and empty notes fade in.
- **Charts** (`app/charts.tsx`, `DayBars` in `app/page.tsx`): bars and meters grow from their baseline; hover or
  arrow keys show a tooltip (date, value, share of the limit; a missing day says "gap, not zero"); line charts get a
  crosshair with every series' value at that time.

**Command Center:** hover or focus a customer anywhere (queue, what changed, customer table): that customer's rows
stay lit and the rest fades. AWS rows have no customer, so they never pretend to belong to one.

**Topology** (`topology/Canvas.tsx`, used by Fleet, Architecture, Telemetry flow, Impact, Dependencies and the
Customer 360° tab): hover or focus a box for a card with kind, health word and icon, evidence type, checks, open
problems, last evidence and facts, and "Open details" to its own page. Its upstream and downstream path stays lit
with a moving dash; the rest fades. Double-click or Shift+Enter opens the resource; +, − and 0 zoom and fit; zoom
buttons and fit glide; a broken box pulses three times when it appears. Only links OpsX recorded or observed are
drawn; links never get a health colour (OpsX doesn't measure link health).

**AWS diagram** (`pages/AwsTopology.tsx`, React Flow): hover a resource and its discovered relationships stay lit and
animate; everything else fades. Zoom buttons follow the theme.

**Fixed on the way:** with a customer chosen in the header, the Command Center went blank when the AWS account
belongs to another customer (the API answers `notAttributed`). It now says "No AWS account for this customer".

**Tested:** clean build OK, web tests 20/20; browser on real lab data (read only): topology hover card and lit path
(Cedar architecture), chart tooltip (Cedar's ingestion), linked hover (Aster), AWS diagram hover (internet gateway).

**Not verified:** the reduced-motion setting in a browser (the rule is in place), light theme, phone width.

### 2f · Ingestion customer detail, allowance editor, Baselines (25 Nov)

**Rebuilt** (old pages kept under `/classic/ingestion/detail` and `/classic/connections/baselines`):
- **Customer detail** (`/ingestion/detail`, `app/pages/IngestionDetail.tsx`):
  - No customer chosen: over / close / no allowance counts, every customer's use today, "Edit limit" or
    "Add allowance", and "Days & hours" (sets the customer).
  - A customer chosen: per allowance the verdict, 4 figures (used, estimate, days over, days without data),
    daily bars for 7 or 30 days with the allowance and 80% lines (a day without data is a gap), pick a day
    (mouse or keyboard) for its hours against the even pace, and what makes up today by sourcetype.
- **Allowance editor** (`app/pages/AllowanceSheet.tsx`): a non-modal sheet. Same API and rules: admin and SOC lead
  save a new version with a required reason; engineers get "Request change" (change request). Warns when today's
  use is already over the new value. Shows the version history.
- **Baselines** (`/connections/baselines`, `app/pages/Baselines.tsx`): monitoring visibility (six answers, never
  merged), expectation changes found by discovery (leads approve or ignore), every customer's checks and next step.
- **Customer 360° · Setup**: the baseline editor is V3 now (`CustomerBaseline`): to review (approve all, one request
  per item, so each is audited), approved expectations with area filter, search and 20 per page, latest result per
  item, "Edit level" (LevelSheet), and the manual expectation form. The legacy `<Baseline>` is no longer embedded.

**Preserved:** every API call, role rule, field, warning and sentence that carries meaning.

**Tested:**
- Clean build as on the server OK; web tests 20/20.
- Browser on real lab data through the read-only proxy (no write button pressed): ingestion summary (2 customers),
  Cedar's days and hours, the allowance sheet opened (save stays disabled until a change and a reason), Baselines
  (146 reporting, 53 waiting), Cedar's Setup tab (53 to review, 49 approved). No console errors. Phone width
  (375 px): no horizontal scroll on the customer detail.

**Not verified:** saving an allowance, approving, ignoring, a level change and a manual expectation (write actions;
owner tests on the server).
