# Shift handoff

Rules: at the start of a session read `MASTER_PLAN.md`, `FEATURE_REGISTER.md`, the latest entry below and the code
map for what you'll touch. At the end, add an entry on top (newest first), update `FEATURE_REGISTER.md` and
`OPEN_ISSUES.md`. Never guess what the other developer changed: read their entry and the commits. Work on
short-lived feature branches into the one integration branch; never push to `main`; never merge, deploy or touch
AWS without the owner's approval.

## Template

```
# Shift handoff — YYYY-MM-DD HH:mm (Bahrain) — Developer 1 or 2
Branch:
Base commit:
Goal for this shift:
Completed (file paths and evidence):
Actual UX/demo result:
Tests run and results:
Not tested / uncertain:
Open risks or blockers:
Files that must not be edited concurrently:
Exact next task (small and testable):
Owner decisions needed:
```

---

# Shift handoff — 2026-11-30 (Bahrain) — Developer 2 — IA restructure S3 check + S4

Branch: `rebuild/opsx-v3`. Base: `6f335c4`. Head: see `git log` (one S4 commit). No local build or test (owner's way).
S3 checked on the lab (read-only): Aster › Evidence and its API work; Aster › Map's three layers open. The Map's inner
"Architecture | Impact" switch is intentional (what-if on one resource; the Impact layer's text points to it).
S4 built: Related panel (situation Investigate view, alarm page), `GET /api/situations/:id/related`, evidence with
customer and server, log excerpts as a third kind (migration `202612161000`), evidence button on related log lines.
Owner: pull and rebuild api and web (the migration runs with them), then check an Aster investigation › Investigate ›
Related, save a log excerpt (Read splunkd.log → Save as evidence), and Aster › Evidence shows it with its server.
S4 checked on the lab: `situations/:id/related` answers 200 with the Splunk server, service state and operations;
the Related panel renders; the old evidence record now names its server (backfill worked).
Owner review of the lab (30 Nov), then a sweep of every page in both scopes. Changed:
- **Superseded later on 30 Nov (owner):** the header customer only filters pages; nothing redirects into the customer
  workspace any more (`ForCustomer` is a pass-through; V3_PROGRESS row IA-FILTER). The original note follows.
- One rule for Customers: with a customer chosen, /customers opens its workspace (no list of all customers); with
  "All customers" the page has one tab row, Customers | Servers | Splunk | Telemetry | Ingestion & licence | Baselines,
  mirroring a customer workspace (`tabRow` in `nav.ts`, `ViewTabs` in `page.tsx`); an item's own views are pills under
  it. Servers and Splunk left the sidebar (Infrastructure keeps AWS, Fleet map, Backup & DR). Breadcrumb "Customers"
  asks for the list (`?customer=all`).
- Header customer picker is one dropdown (status, open problems, find box past 8 customers), not a row of chips.
- Customer Overview: the "For <customer>:" link row (copies of the tabs) is gone; its section links stay inside the
  workspace; "Needs attention" names the host or log type; the expectations table shows 10 rows and links to Telemetry.
- Customer header shows no state while loading (was "Not checked"); servers without an environment label no longer say
  "no environment"; the Map's inner "Architecture | Impact" switch is a "What if it fails" checkbox.
Seen, not changed yet: probable-cause text that lists 22 log types in full; three different check totals on Telemetry
(97 / 95 / 102); a "Volume within normal" problem reads oddly while Broken.
Next: S5 (Timeline, Search Studio context, Integrations & access), then S6 (Phase 2 UX).

---

# Shift handoff — 2026-11-30 (Bahrain) — Developer 3 — Phase 5 started

Branch: `rebuild/opsx-v3`. Base: `749ae2d`. The owner said to start Phase 5 and was away; **the lab tunnel was down**,
so nothing was checked on the lab.

**Completed:**
- Review of Phases 1–4 against the code, and the Phase 5 design: `docs/rebuild/PHASE5_DESIGN.md`.
- Baseline of every suite: all match the handover.
- Phase 5 server:
  - collector parts `history`, `allocation` and `credits`;
  - `aws/finance.ts`;
  - `GET /api/aws/billing/:id/finance`;
  - migration `202612151000`.
- Phase 5 web: Platforms › AWS › Cost rebuilt (`web/src/app/pages/AwsCost.tsx`). Old page at `/classic/aws/cost`.
- Docs: `V3_PROGRESS.md` P5, `OPEN_ISSUES.md` Q15–Q18 and R25, `CODE_MAP.md`, `PHASES_2_5.md`.

**Tests:** server 682/682; tsc clean; web 78/78 and build. The page was looked at against a throwaway local mock fed by
the real `finance.ts` (scratch folder only, not in the repo).

**Not tested:**
- Anything against real AWS billing data.
- The `credits` part with the real SDK (not installed).
- Light theme of the new page.

**Owner decisions needed:**
- Q15: the Billing SDK package, for remaining credits.
- Q16: the request cap, 20 → 30.
- Q17: the allocation tag key and activating it.
- Q18: resource-level cost.
- R18 before customer figures are used.

**Exact next task:**
1. The owner pulls, rebuilds and runs the billing doctor and one refresh (R25).
2. Compare the history with the Billing console.
3. Fix what that shows.
4. Then the Phase 4 items in `PHASE5_DESIGN.md` §2, in their order.

---

# Shift handoff — 2026-11-30 (Bahrain) — Developer 2 (outgoing) — full developer handover

Branch: `rebuild/opsx-v3`. Head before this: `7400400`. Docs only; no code changed.
Completed: `docs/DEVELOPER_HANDOVER.md` (start there); status updates in `PHASES_2_5.md` (Phase 2 accepted for the lab,
Phase 3 and 4 status), `OPEN_ISSUES.md` (Q14 customer-based workspace, R21 Phase 2 UX, R22 reinstall readers, R23 ACL,
R24 unverified items), `V3_PROGRESS.md` (H1), `ROADMAP.md` and `ARCHITECTURE.md` pointers, `rebuild/README.md`.
Next developer's first task: handover §9 (verify claims and tests, lab acceptance with the owner, then the
customer-based workspace design). Phase 5 only after the owner's go-ahead.

---

# Shift handoff — 2026-11-29 (Bahrain) — Developer 2 — Phase 4 change: Server File Explorer (ADR-0015)

Branch: `rebuild/opsx-v3`. Base: `1153a54` (connection edit + Doctor fixes). Head: see `git log`.
Goal: owner's requirement change: browse any registered server's files from `/` (read-only), VS Code-like, Splunk
extras kept, without weakening the Splunk reader.
Completed: ADR-0015; `deploy/server-files/*` (agent, installer, SSM document, tests); `server/src/server-files/*`, migration
`202612131000_server_files.sql`; Doctor + connection-edit rules know `OpsX-FileRead`; web `ServerFiles.tsx`, shared
`FileExplorer` (SplunkConfig.tsx), server file kinds in `conf-text.ts`; runbook `docs/runbooks/server-files.md`.
Tests: agent 64/64; live install + reads in a throwaway container (found and fixed: minimal images lack `runuser`, so the
helper now drops privileges itself); server and web tests + build.
Not tested: SSM transport to a real server; the UI against a real server.
Next: owner installs the reader on one lab server (Q12) → Server files › Access › Connect → Check reader → browse.
Owner decisions: Q12 (and Q11).

---

# Shift handoff — 2026-11-29 (Bahrain) — Developer 2 — Phase 4, P4.4 (controlled configuration editing)

Branch: `rebuild/opsx-v3`. Base: `765f19f` (P4.1–P4.3). Head: see `git log` (one P4.4 commit).
Goal: editing of local .conf files: draft → diff → validate → request → approve → apply → verify → rollback.
Completed: ADR-0014 addendum; `deploy/splunk-config/opsx-splunkconf-apply` + `OpsX-SplunkConfigApply.ssm.json`; helper verbs
`stage/apply/restore/check` + SHA-256 in reads; `install.sh --apply/--apply-ssh-key`; migration
`202612121000_splunk_config_edit.sql`; `server/src/splunk-config/{change.ts,config-change.controller.ts}`; operator, policy,
override wiring; web `SplunkConfigEdit.tsx` (editor, side-by-side diff, validation, request, Changes view), Access edit
settings, drawer file diff (also guards previews without `changes`, e.g. macro operations); runbook editing section.
Tests: writer/reader 103/103; server 632/632; web 71/71 + build; live write path on a throwaway splunk/splunk container
(`opsx-splunk` untouched); migrations on a throwaway Postgres.
Not tested: SSM transport of chunks to a real server; the UI end to end with the operator (needs the lab set-up);
`splunk cmd python3` on a systemd install (only Docker mode checked live).
Next: owner installs reader + apply step on the lab (Q11) → change a harmless local setting in the lab, approve with Admin
Override, verify, roll back → P4.5 (investigation links into the explorer, browser tests).
Owner decisions: Q11.

---

# Shift handoff — 2026-11-29 (Bahrain) — Developer 2 — Phase 4, P4.1–P4.3 (Splunk Configuration Explorer, read-only)

Branch: `rebuild/opsx-v3`. Base: `e4c0f9b` (Admin Override). Head: see `git log` (one Phase 4 commit).
Goal: start Phase 4 of the owner's brief: discovery and design (P4.1), read-only file explorer (P4.2), effective
configuration (P4.3). Editing (P4.4) only after the read-only part works on the lab.
Completed: ADR-0014; reader `deploy/splunk-config/{opsx-splunkconf,splunkconf.py,OpsX-SplunkConfig.ssm.json,test-splunkconf.sh}`;
`install.sh --config/--config-ssh-key` (+ uninstall), bundle + install command (`config`); migration
`202612111000_splunk_config.sql`; `server/src/splunk-config/*` (`/api/splunk/config/*`); web Platforms › Configuration
(`SplunkConfig.tsx`, `conf-text.ts`); runbook `docs/runbooks/splunk-config.md`; maps and progress rows.
Tests: reader 70/70; live on a throwaway splunk/splunk container (Splunk 10.6, never started; `opsx-splunk` untouched):
Splunk's Python 3.13 as user splunk, list/read/find/stat/btool all answered, secrets hidden, escaping link refused, answers
≤ 19.3k chars; server tsc + all tests; web 70/70 + build; migrations on a throwaway Postgres.
Not tested: the SSM path to a real server, the UI against real data (no reader on the lab yet), REST conf comparison
(depends on the read-only token's permissions; shown as "not available" when Splunk refuses).
Risks: `splunk cmd python3` needs `etc/splunk-launch.conf` (present on real installs); btool output for very large confs
is cut to stanza names (the UI asks for a stanza).
Next: owner installs the reader on the lab Splunk (Q11) → Configuration › Access › Connect → Check reader → open
`etc/system/local/inputs.conf`, Effective for `inputs`; then P4.4 (drafts, diff, validation, approval, apply, verify, rollback).
Owner decisions: Q11.

---

# Shift handoff — 2026-11-28 (Bahrain) — Developer 2 — Phase 3 (Splunk Search Studio and macros)

Branch: `rebuild/opsx-v3`. Base: `ad13b67` (Phase 2 + Control-tab buttons). Head: see `git log` (one Phase 3 commit).
Goal: Phase 3 of the owner's brief: saved parameterised SPL, one approved search on several Splunks (results apart),
native macro management, without weakening the read-only connector or approvals.

Completed: ADR-0012; migration `202612091000_search_studio.sql`; `server/src/search-studio/*` (rules, runner, Splunk
jobs/macros REST, macro operations, controller) + tests; operator runs `splunk.macro.*`; policy always-approve for macro
changes; situation API lists searches; web Platforms › Search studio (5 views), situation "Searches run", operation
drawer knows macros; runbook `docs/runbooks/search-studio.md`. Splunk REST facts verified against the 9.4 reference
(listed in the ADR). Phase 2 feedback recorded (P2b).
Tests: server 596/596, web 63/63 + build, migrations on throwaway Postgres.
Not tested: anything against a real Splunk. The Access view must allow a role on a Splunk before anyone can search it.
Owner decisions: Q10 (macro-change token with admin_all_objects; roles per Splunk; limits). Q9 still open (Phase 2).
Next: owner pulls, rebuilds, migrates → Access: allow engineer on a lab Splunk → Search: run an ad-hoc search, a saved
search with a parameter, then an approved search on both lab Splunks → Macros list → Phase 3 acceptance.

---

# Shift handoff — 2026-11-28 (Bahrain) — Developer 2 — Phase 2 (Splunk Control Center)

Branch: `rebuild/opsx-v3`. Base: `e06b986` (Phase 1 fixes). Head: see `git log` (one Phase 2 commit).
Goal: Phase 2 of the owner's brief: status, start, stop, restart, version, splunkd.log of self-hosted Splunk from
OpsX, through the existing operations engine and remote-execution adapters (no second execution system).

Completed: ADR-0011; migration `202612081000_splunk_control.sql`; `server/src/operations/splunk-control.ts` +
`.controller.ts` + tests; operator runs Splunk operations; SSM doctor accepts the control document; `pinOf` exported;
change and situation APIs list linked operations; Activity log carries an operation's customer; web Control view
(`app/pages/SplunkControl.tsx`), "Operations" nav item (was AWS operations), operation drawer knows Splunk; situation
"Actions taken"; change page "Operations under this change"; `deploy/splunk-control/*`; runbook.
Tests: server 561/561, web 63/63 + build, wrapper 29/29, migrations on throwaway Postgres.
Not tested: anything against a real Splunk server (needs set-up on a lab server and the owner's go-ahead, Q9).
Incident: R20 (local `opsx-splunk` container started by the first wrapper-test run; owner decides on stopping it).
Next: owner pulls, rebuilds, migrates → server check of the Control view (not-configured state) → owner sets up one
lab instance (runbook) → status/logs check → with go-ahead, a restart on the lab instance → Phase 2 acceptance.

---

# Shift handoff — 2026-11-28 (Bahrain) — Developer 2 — Phase 1 (navigation architecture)

Branch: `rebuild/opsx-v3` (worktree `~/OpsX-v3`). Base commit: `1d17dcf`. Head: see `git log` (one Phase 1 commit).
Goal: owner's "New Development Goals" Phase 1: one home per capability, navigation rebuilt from a full audit, no tab
row repeating the sidebar, old links working, context kept. Phases 2–5 recorded only; Phase 6 postponed.

Completed:
- Audit and map: `docs/rebuild/NAVIGATION_MAP.md` (rules, 14 findings and fixes, section → item → views table,
  contextual entry points, redirects, known limits).
- Registry: `web/src/app/nav.ts` (`WORKSPACES` with `views`/`viewStyle`/`crumbTo`, `REDIRECTS`, `viewAt`,
  `crumbsFor`, `searchPages`); `web/src/app/crumbs.tsx` (header breadcrumb, `useCrumb`); `ViewTabs` in `page.tsx`.
- Pages use the registry: Telemetry, Ingestion, Splunk, Topology, AWS, Connections, Change requests (filter),
  Automation › Access. New Map view `AwsNetworkPage` (`app/pages/Topology.tsx`, route `/topology/aws`).
- Shell: breadcrumb in the header, sidebar customer list removed, `TopbarOff` for everything outside `/classic`,
  search from the registry. `main.tsx`: redirects generated from `REDIRECTS` (query kept).
- Docs: `PHASES_2_5.md`, CODE_MAP §0/5.4, REPOSITORY_MAP §4, FEATURE_PARITY homes, DESIGN_LANGUAGE §2/§6/§10.

Tests run: `npx tsc --noEmit` clean; `npm test` (web) 63/63 incl. 16 new in `app/nav.test.ts`; `npm run build` ok.
Not tested: browser journeys (local tunnel :15180 was down; owner's rule is to test on the server after a pull).
Open risks: users who bookmarked `/aws/explore?view=map` land on `/topology/aws` (redirect); the Customers list in the
sidebar is gone (header switch + Customers page + Ctrl K instead).
Files not to edit concurrently: `web/src/app/nav.ts`, `AppShell.tsx`, `main.tsx`, `page.tsx`.
Exact next task: owner pulls → server browser pass of the Phase 1 journeys (listed in the Phase 1 report) → fix → owner
accepts Phase 1 → Phase 2 (Splunk Control Center).
Owner decisions needed: Phase 1 acceptance; Phase 2 questions in `PHASES_2_5.md`.

---

# Shift handoff — 2026-11-26, morning (Bahrain) — Developer 2

Branch: `rebuild/opsx-v3` (worktree `~/OpsX-v3`; `~/OpsX` main and Developer 1's `~/OpsX-Next` untouched).
Base commit: `513f668` (previous Dev 2 entry). Head: `0bdeead`. Everything is pushed; nothing uncommitted.
Goal: the owner's "complete UI/UX redesign" direction: a new product feel, not cosmetic fixes; keep every function;
verify in the browser on real lab data; no fake data.

Completed (each row with evidence in `V3_PROGRESS.md`; files in `CODE_MAP.md`):
- **Navigation (owner's OK):** ten sections, no page tab row repeats the sidebar; AWS has one tab row, views as pills.
- **Shared parts (`web/src/app/`):** `StatStrip` and `KpiStrip` (a row of figures as one strip; empty cells stay plain),
  `FilterChips`, `ZeroOr`, `table.tsx` (sort, 50-row pages, copy ID), `panel.tsx` (side panel), `problems.ts` (one
  open-problem definition), `scope-url.ts` (customer and window in the address). Every row of figure cards in the app
  now uses a strip; old pages' `.dk-tiles` are restyled to match (CSS only, `console/ops.css`).
- **Map:** automatic layout with elkjs 0.12.1 (owner's OK), compact controls, problem panel map.
- **Pages redone:** Home, Problems, Customers (one customer page), Splunk list, environment detail and the four
  sub-views, Telemetry (Sources counts now agree; table by default past 24 sources), Changes and Automation,
  Reports/KPIs, Settings, Resource 360° (Operate beside the map), change page in two columns.
- **AWS read-only views rebuilt in V3 parts:** Explore › Inventory (`app/pages/AwsInventory.tsx`), Accounts › Regions
  map (`app/pages/AwsRegions.tsx`).
- **Bugs found and fixed on real data:** AWS budget counted twice (R16); Telemetry "Not reporting" group 42 vs title 18;
  Explore › Changes switch jumped to the inventory (shared `?view=`, now `?sub=`); "read now ago / never ago" on Home;
  "issue" wording and "(s)" plurals; Email sign-in title twice; sideways scroll on Connections, Activity, Recovery.
- **Server (needs deploy):** R15 `GET /api/problems/summary` + `portfolio[].problems` + `overview.counts.open_problems`
  (`server/src/assurance/problems.ts`, tested; SQL run on a throwaway Postgres with all migrations, then removed).
  R17 AWS cause wording (`situations.ts`).
- **Checks:** consistency scan of 49 pages (one h1, wording, plurals, crashes, undefined/NaN); phone pass at 375 px:
  0 px sideways scroll on 44 pages, titles full width, mobile menu works.

Tests: web 54/54, server 537/537, type-check clean, clean build OK (as on the server) after every commit.
Not tested: every write action I didn't change but whose page I touched (approve/decide changes, AWS operations,
snapshots, restore tests, templates, mailbox sign-in, Setup) — the test proxy is read-only (GET only), so these need the
owner's test on the server. Reduced motion checked by code only. Light theme spot-checked only.
Open risks or blockers:
- R14: the dev auto-login switch (`OPSX_DEV_AUTO_LOGIN`) must be unset and removed before real use.
- R15 and R17 are fixed in code but not deployed; until then old pages label their count "alarms" (`openOf()`).
- Still old components (restyled, logic unchanged): AWS Cost (has 4 writes), Recovery and Templates (writes), Operations
  queue (writes), Accounts & access list, Security sub-views, Map side panel, Activity drawer, Change history retention,
  My account / Email sign-in (OAuth flows). Rewriting them needs a server test of each write.
Files that must not be edited concurrently: `web/src/app/page.tsx`, `web/src/app/problems*.ts*`,
`web/src/console/ops.css` (legacy restyle block at the end of the `.legacy` rules), `web/src/app/pages/Aws.tsx`.
Exact next task (small and testable): rebuild AWS › Accounts & access list (`AccountsView`, read part only) in V3 parts,
keeping its add/edit buttons as they are; browser-check on the lab account.
Owner decisions needed:
1. Deploy `rebuild/opsx-v3` to the test server so R15/R17 go live and the write flows can be tested.
2. Test the write flows listed above on the server, then say which old AWS views to rewrite next.
3. When to remove the sign-in switch (R14).

---

# Shift handoff — 2026-11-25, late night (Bahrain) — Developer 2

Branch: `rebuild/opsx-v3`. Base commit: `1eae8be`. Worked in a separate worktree (`~/OpsX-v3`), so `~/OpsX` (main) and
Developer 1's `~/OpsX-Next` were not touched.
Goal: UX plan P0 (trust and consistency), then topology, interaction details and the navigation review.

Completed (details: `V3_PROGRESS.md` rows P0 and T1):
- P0: one definition of "open problem" (`web/src/app/problems.ts`, provider `problems-context.tsx`) used by the sidebar,
  header picker, customer cards and table, Customer 360°, Command Center and Open alarms; shared problems listed, marked
  and never counted as a customer's; AWS hygiene apart; Telemetry headline agrees with the customer's state.
- T1: no traffic animation on topology links; folded host groups no longer drawn Healthy over broken members; source →
  Splunk hop delivery state; connections with their evidence in the hover card.
- Navigation review and research patterns: `UX_REDESIGN_PLAN.md` §7b, §7c. Recommendation: approve the map with
  Backup & DR as its own entry; build P1 menu-only first.

Tests: web 37/37 (18 new), type-check clean, clean build OK (as on the server).
Later the same night, after the owner signed in: browser check on real lab data through the read-only proxy (table in
`V3_PROGRESS.md` P0). It found and fixed: AWS budget counted twice (R16, AWS now counted once as AWS conditions), a
capped "verified recoveries" figure, "now ago" in 49 places, the topology card running off-screen.
Not tested: half-screen width, keyboard-only pass, reduced motion, signed-out and denied states.
Open risks: OPEN_ISSUES R15 (server endpoints still count alarms), R17 (AWS budget's cause text is Splunk wording).
Later: P1a done and browser-checked: customer and time window in the address (`web/src/scope-url.ts`); Back/Forward,
reload and shared links keep them.
Later: P2a done and browser-checked: shared table block (`web/src/app/table.tsx`: sort, 50-row pages, copy ID, time
zone); Audit log and What changed use it. Then change lists and the Telemetry Sources table too; Activity log figures
say when they cover only the loaded records.
Later: I1 done and browser-checked: problems open in a resizable side panel beside the queue (`app/panel.tsx`,
`app/pages/ProblemPanel.tsx`). Then the Command Center queue uses it, and topology detail uses it under 1280 px.
Then related infrastructure on a small map in the problem panel (topology impact model).
Then Q1: keyboard, reduced-motion and half-screen passes (skip link, panel focus in and out fixed; reduced motion by
code check only). Then P2b quiet headers (one-line `PageHeader`, all-zero rows collapsed, Telemetry sources vs
checks labelled). Next without decisions: R15 (serve the open-problem definition from one API so `opsxctl` and old
pages agree) and R17 (AWS budget cause text), both server work for the owner to deploy. Owner decisions (UX plan §7)
unblock the menu restructure (P1) and elkjs layout (P4).
Files not to edit concurrently: `web/src/app/problems*.ts*`, `web/src/topology/Canvas.tsx`, `web/src/topology/model.ts`.
Exact next task: browser check of P0/T1 on real data; then P1 without decisions: customer and time window in the URL
(Back/Forward and shared links keep them).
Owner decisions needed: UX plan §7 decisions 1–4 (map, with the §7b change; customer page; elkjs; order).

---

# Shift handoff — 2026-11-25, night (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`. Owner: the platform is noisy, tabs repeat, no planned map, diagrams weak; review it as a
user and make a plan. The owner continues in another account.

Completed: walk through all 53 pages on the server (read only) and the redesign plan,
**`docs/rebuild/UX_REDESIGN_PLAN.md`** (findings with numbers, new map, screen sketches, phases P0–P5, decisions).
No code changed.

Exact next task: get the owner's 4 decisions (plan section 7), then P0: one definition of "open problem" so every
screen shows the same, scope-labelled numbers.

---

# Shift handoff — 2026-11-25, late evening (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`. Owner: "go through them all, let's finish them" (the remaining rebuild items).

Completed (rows in `V3_PROGRESS.md`):
- 8 Reports and KPIs; 9a Administration and What changed (earlier today).
- 6a–6c, the whole Automation Studio:
  - allowed commands, API integrations, playbooks, runs & approvals and servers & access (`app/pages/Automation.tsx`,
    `app/pages/ServersAccess.tsx`);
  - the workflows list (`app/pages/Workflows.tsx`);
  - the visual editor, in the V3 frame with its old canvas inside (`pages/WorkflowStudio.tsx` exports `Editor`).
- 9b Connections (onboarding & doctor, connections, notifications, integrations) and Lab (`app/pages/Connections.tsx`,
  `app/pages/Lab.tsx`). The add-connection form (secrets) is the old one, embedded. The integration catalog listed AWS,
  email, HTTP and SSH/SSM as planned or locked; it now follows the connection types OpsX has.
- 9c Sign-in screens (`app/pages/Auth.tsx`); My account uses the V3 password form.
- Every page now opens in the V3 shell. Old pages are under `/classic/...`.

Tests:
- Clean build (as on the server) OK; web tests 20/20.
- Each page browser-checked on real lab data, read only, with no console errors.
- The sign-in screen was checked signed out through a second test proxy with no API (`-Port 5191 -Api http://127.0.0.1:9`).

Not tested: every write button on these pages (the test proxy passes GET only). Owner: try them on the server.

Still embedded (old content inside the V3 frame), each with real write flows that need server testing:
- 5b-2: change detail, form and decide.
- 4c-2: AWS inventory, map and changes.
- 4d-2: Resource 360° workspace.
- 4e-2 / 7: AWS cost, accounts, recovery (plans, drills, templates), operations.
- 6c-2: the workflow canvas.

Lab findings:
- 8 of 15 lab scenarios failed on their last run (20–27 days ago); 7 have never run.
- 3 of 5 connections are "Partly": AWS change, AWS lab, Lab billing.

Exact next task: the owner tests this batch on the server. Then the "-2" rebuilds one at a time, read-only parts first.

---

# Shift handoff — 2026-11-25, after midnight (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`. Owner chose Infrastructure & Cloud for milestone 4, split into 4a–4e (`V3_PROGRESS.md`).

Completed: 4a-1, Splunk environments, environment detail and the Customer 360° Splunk tab
(`web/src/app/pages/Splunk.tsx`). Old pages at `/classic/splunk`, `/classic/infrastructure/:id`. The delivery check
(3c) is now browser-checked too.

Tests: clean build OK, web tests 20/20, browser on real lab data (read only), no console errors.

Later: 4a-2 done (`web/src/app/pages/SplunkOps.tsx`): server performance, diagnostics, scheduled searches,
forwarders. Browser-checked on real lab data. The whole Splunk area is now V3.

Later: 4b done (`web/src/app/pages/Topology.tsx`): fleet, architecture, telemetry flow, impact, dependencies and the
Customer 360° topology tab in the V3 frame. `pages/Topology.tsx` now exports `toCanvas`, `linkLabels`, `useDraft`,
`impactDrawing`, `CLASS_WORD` for reuse; its `ImpactPanel` is still used inside the situation page.

Later: 4c done (`web/src/app/pages/Aws.tsx`): AWS frame, command center, explore compute / storage / alarms. The
inventory, map and changes views are embedded. `pages/AwsOperations.tsx` now exports `Account`, `Resource`,
`instanceView` and `MOVED`.

Later: 4d done (`web/src/app/pages/AwsResource.tsx`): Resource 360° frame and the AWS investigation page.
`pages/AwsResource360.tsx` exports its evidence panels and `TAB_LABEL`; `ResourceWorkspace` has a `bare` prop.

Later: 4e done. Every AWS section is in the V3 frame; Security has a V3 shell (`pages/AwsSecurity.tsx` exports its
helpers and views; `pages/AwsOperations.tsx` exports `AccountsView`). Milestone 4 is complete at frame level.

Later: 5a done (`web/src/app/pages/Operations.tsx`): change requests, scheduled changes, change history and the
activity log. `pages/Activity.tsx` exports `VisibilityStrip`, `EventDrawer` and its types; `pages/ChangeManagement.tsx`
exports `Retention`.

25 Nov: 5b done at frame level (`ChangeShell`); temporary sign-in switch `OPSX_DEV_AUTO_LOGIN` added at the owner's
request (see V3_PROGRESS 5b and OPEN_ISSUES R14: it must be removed before real use).

Exact next task: the owner chooses from the remaining plan (V3_PROGRESS milestones table).
Owner decision noted: opsx-splunk-02 is attributed to Aster (account-level) but monitored as Cedar's Splunk.

---

# Shift handoff — 2026-11-25, night (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`. Owner chose a plain Investigations rebuild for milestone 3 (no workflow actions).

Completed (details in `V3_PROGRESS.md`, 3a–b): open alarms and situations (`web/src/app/pages/Investigations.tsx`),
situation detail and alarm page (`web/src/app/pages/InvestigationDetail.tsx`). `pages/IssueWhy.tsx` now exports
`Observed` and `IssueData` for reuse. Old pages under `/classic/issues…`.

Tests: clean build OK, web tests 20/20, browser on real lab data (read only), no console errors.
Not tested: the write buttons on these pages; phone width.

Later the same night: 3c done. The delivery check is in V3 (`web/src/app/pages/Delivery.tsx`, old page at
`/classic/telemetry/delivery`). Clean build and tests pass; not browser-checked (the session expired, and the
read-only proxy can't sign in).

Exact next task: milestone 4. Its content needs the owner's word: the plan still says "Automation Studio
rebuild", which came from the automation misunderstanding (see V3_PROGRESS row A).

---

# Shift handoff — 2026-11-25, late (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.

Owner clarified: "automation" meant UI motion and interactive visuals. Done (details in `V3_PROGRESS.md`, "M"):
motion tokens and reduced-motion rule (`web/src/app/app.css`, `web/src/app/motion.ts`), page/tab transitions,
hover and press feedback, chart tooltips (`web/src/app/charts.tsx`, `web/src/app/page.tsx`), linked hover on the
Command Center, interactive topology (`web/src/topology/Canvas.tsx`, styles in `web/src/console/console.css`),
AWS diagram hover (`web/src/pages/AwsTopology.tsx`, `web/src/pages/aws.css`).
Fixed: Command Center blank page when the header's customer doesn't own the AWS account.

Tests: clean build OK, web tests 20/20, browser on real lab data (read only).
Not tested: reduced motion in a browser, light theme, phone width.

Owner decision needed: what milestone 3 should contain now that "automation" meant motion (see V3_PROGRESS row A).

---

# Shift handoff — 2026-11-25, evening (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.

Completed (milestone 2f, details in `V3_PROGRESS.md`):
- `/ingestion/detail` in V3 (`web/src/app/pages/IngestionDetail.tsx`): all-customers summary, and per customer the days
  (7/30), any day's hours, and today's contributors.
- Allowance editor as a V3 sheet (`web/src/app/pages/AllowanceSheet.tsx`), same API and role rules.
- Baselines page and the Customer 360° Setup baseline editor in V3 (`web/src/app/pages/Baselines.tsx`).
- Old pages kept at `/classic/ingestion/detail` and `/classic/connections/baselines`.

Tests: clean build OK, web tests 20/20, browser on real lab data (read only), no console errors.

Not tested: every write on these pages (save allowance, approve/ignore, level change, manual expectation).
Owner: please try one of each on the server.

Exact next task: milestone 3, Investigations with actions in place (suggested playbook, approval, run, recovery check).

---

# Shift handoff — 2026-11-25, afternoon (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.

**Server:** milestones 1–2e run on the server (owner pulled e1d5b3f). 13 pages loaded with live data under the production security policy, with no violations. The write buttons were not tried.

Completed (owner's automation requirement, 25 Nov):
- **Navigation:** Automation Studio and Operations are now their own workspaces, with a live counter for approvals waiting.
- **Command Center:** an "Automation & operations" section, read only.
- **Plan and docs:**
  - The plan now has milestones 3–6, with the "actions in place" rule (`V3_PROGRESS.md`).
  - Parity rows 5.19–5.23.
  - The repository map lists the workspaces and the automation code.
- **Customer cards:** the narrow-width fix.

Tests: clean build (as on the server) OK; web tests 20/20; audit 0. Browser on lab data (read only): Command Center section and sidebar, no console errors.
Next: 2f, the ingestion customer detail, the allowance editor and Baselines. Then 3, Investigations with actions in place.

---

# Shift handoff — 2026-11-25, midday (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.
Completed: milestone 2e, which covers:
- the ingestion overview, the allowance analysis and the capacity warnings (`app/pages/Ingestion.tsx`);
- the Customer 360° ingestion tab, now using them;
- `Runway`, shared in `app/charts.tsx`.

Tests: web build and tests 19/19, audit 0; browser on lab data (read only), no console errors.
Findings for the owner:
- Cedar's allowance was passed on 16 of 30 days (35 MiB allowed, about 62 MiB a day sent).
- BGIST-L flaps under a Critical level (from 2d).

Next: 2f, the ingestion customer detail (`pages/Telemetry.tsx` `TelemetryLicence`, `LicenceView.tsx`, `AllowanceEditor.tsx`) and Baselines (`Baselines.tsx`, `Baseline.tsx`).

---

# Shift handoff — 2026-11-25, morning (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.
Completed: milestone 2d, which covers:
- the source detail page (`app/pages/SourceDetail.tsx`);
- the limit editor as a side panel (`app/pages/LevelSheet.tsx`), which Sources now uses.

Tests: web build and tests 19/19, audit 0. Browser on lab data, read only: BGIST-L's tabs, and the editor opened but not saved.
Finding for the owner: BGIST-L (Cedar) repeats an 18-minute silence about every 16 minutes under a Critical level. An exception decision is likely needed.
Next: 2e, Ingestion & licensing (`pages/Ingestion.tsx`, `LicenceView.tsx`, `AllowanceEditor.tsx`) and Baselines (`Baselines.tsx`, `Baseline.tsx`).

---

# Shift handoff — 2026-11-25, early (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.
Completed: milestone 2c, Telemetry Sources rebuilt (`app/pages/TelemetrySources.tsx`).
Tests: web build and tests 19/19, audit 0. Browser on lab data, read only: all views, the decisions panel (nothing approved), and the table side panel.
Not tested: the write actions (approve, exceptions, level edit) — test on the server.
Next: 2d, the source detail page (`pages/SourceDetail.tsx`) and the level editor; then 2e, Ingestion & licensing, and Baselines.

---

# Shift handoff — 2026-11-24, late night (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.
Completed: milestone 2b, which covers:
- the Telemetry frame;
- Matrix, History, Volume & quality and Blind spots, rebuilt (`app/pages/Telemetry.tsx`);
- shared charts (`app/charts.tsx`).

Tests: web build and tests 19/19, audit 0; browser on lab data (read only), desktop and phone, no console errors.
Next: 2c, the Telemetry Sources page:
- `pages/Telemetry.tsx` `TelemetrySources`, plus `console/SourceCards.tsx`, `SourceTable.tsx`, `SourceDetail.tsx`;
- the approve and exception actions (writes, to check on the server).

Files not to edit concurrently: `web/src/app/*`, `web/src/main.tsx`.

---

# Shift handoff — 2026-11-24, night (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3`.
Completed: milestone 2a, the Customers list and Customer 360°, in `web/src/app/pages/Customers.tsx`. Details: `V3_PROGRESS.md`.
Tests: web build and tests 19/19; browser on lab data (read only) at 1440 and 375 px, no console errors.
Not tested: adding a customer and changing settings (write actions, to check on the server); 4 embedded tabs not looked at.
Next: 2b, the Telemetry pages (`pages/Telemetry.tsx`, 1,901 lines, and `TelemetryViews.tsx`), Ingestion and Baselines.
Files not to edit concurrently: `web/src/app/*`, `web/src/main.tsx`.

---

# Shift handoff — 2026-11-24, evening (Bahrain) — Developer 1

Branch: `rebuild/opsx-v3` (V3 rebuild authorised by the owner, 24 Nov). Progress: `docs/rebuild/V3_PROGRESS.md`.

Completed: milestone 1, which covers:
- the design system: Tailwind and shadcn/ui, with the old CSS in `@layer legacy`;
- the new shell and 8-workspace navigation (`web/src/app/`);
- the Command Center, rebuilt on real APIs with Splunk and AWS in one queue;
- the old Overview kept at `/classic/overview`.

Tests:
- web: build OK, tests 19/19.
- server: 529/529.
- Browser, on real lab data through `web/scripts/readonly-proxy.ps1` (GET only): 1440, 960 and 375 px, dark and light. No console errors.

Not tested: the server build and a session there, other old pages inside the shell, keyboard-only navigation.
Server test (owner): `cd ~/OpsX && git pull && cli/opsxctl start`. The branch is already checked out there.
Next: milestone 2, Customers & Services (Customer 360°, telemetry, ingestion, baselines), including the checks vs sources count mismatch.
Files not to edit concurrently: `web/src/app/*`, `web/src/main.tsx`, `web/src/components/ui/*`.

---

# Shift handoff — 2026-11-24, afternoon (Bahrain) — Developer 1

**Base changed (owner, 24 Nov):**
- Work improves the old OpsX code directly, on branch `rebuild/opsx-v3`, created from `main` `0d33fee`.
- The server's `~/OpsX` checks out this branch and keeps its existing setup and connections.
- The `opsx-next`-based branch `rebuild/unified-soc-platform` is reference only. Its docs and prototype were copied here.

Completed:
- One status vocabulary in the web app: `STATE_WORD`, `SOURCE_WORD` and `TONE_WORD` in `web/src/console/ui.tsx`. Eight pages had their own words: "Failing", "OK", "Fine", "Warning", "Late" and "Cannot evaluate" are gone. This fixes live defect R8, part 1.

Tests:
- Baseline on `main`: server 529/529, web 14/14.
- After the change: web build OK, web 14/14.

Not tested: the change on the server (to do: pull, `cli/opsxctl start`, look at Customers, Environments and Telemetry).
Open: Overview "Degraded" vs Customers "Broken" for the same Splunk. Both read the same `health_report` fact, so this needs a live check on the server.
Next: owner tests on the server; then the rest of R8 (counts that disagree, budget alarm label, visible customer filter, Stop/Reboot out of the header).

---

# Shift handoff — 2026-11-24, late morning (Bahrain) — Developer 1

Branch: `rebuild/unified-soc-platform` @ `ff4d3dd` + this slice (commit pending the owner's OK)
Goal: milestone 1, slice 1 (`docs/rebuild/MILESTONE_1.md`).

Completed:
- `packages/splunk` and `packages/assurance`: the old SOC rules and Splunk reads, ported with their tests.
- `scripts/check.sh` now builds instead of running `tsc --noEmit`. That fixes a fresh-clone and CI failure, and stale types.

Tests:
- Old tests on `main` `0d33fee`: 157/157 (baseline).
- The same tests here: 157/157.
- `check.sh` quick: PASS, unit 283/283.

Not tested: integration (no database change in this slice); no live Splunk read yet (slice 3, server only).
Next task: slice 2, migration `0008_soc`, once the owner confirms "customer = tenant".
Files not to edit concurrently: `packages/assurance/src/*`, `packages/splunk/src/*`.

---

# Shift handoff — 2026-11-24, morning (Bahrain) — Developer 1

Branch: `rebuild/unified-soc-platform` (local, created from `825bc16` = `origin/opsx-next`); nothing committed yet
Base commit: `825bc16` (foundation, owner direction 24 Nov: `opsx-next` + old OpsX `main` `0d33fee` as functional baseline)
Goal for this shift: the development pipeline before any new feature (owner approval 24 Nov).

Completed:
- `docs/rebuild/DEVELOPMENT_PIPELINE.md`: normal flow in 5 steps, 11 stages, change classes, status words, server package template, tooling audit.
- `TASK_CHECKLIST.md` and `reports/`.
- `scripts/check.sh` (quick / full / smoke) and `scripts/check-secrets.mjs`.
- prettier 3.9.10. It reformatted 129 code files once; formatting only, verified by the full checks.
- `.github/workflows/ci.yml`.
- `.claude/launch.json` (browser checks) and `OPSX_DEV_API` in `apps/web/vite.config.ts`.
- `AGENTS.md` pipeline section; repository map §12 and §13.
- Demo task: the setup page footer, and the setup page saying when the API is down (`reports/2026-11-24-setup-page-states.md`).

Tests run and results:
- `check.sh full`: PASS (unit 126/126, integration 75/75, build, audit 0 vulnerabilities).
- `check.sh quick` after the demo: PASS.
- Browser: setup page at 1440 px and 960 px, plus the API-down state and its retry. No unexpected console errors.

Not tested / uncertain:
- CI has not run (not pushed).
- The smoke level has not run since the pipeline was added.
- No server validation.

Open risks or blockers: R11 (skills describe old paths), R12 (no ESLint, no web unit tests, no Playwright).
Files that must not be edited concurrently: `scripts/check.sh`, `docs/rebuild/DEVELOPMENT_PIPELINE.md`.
Exact next task: the owner OKs commit and push, then pulls and tests. Then milestone 1: port the Splunk/SOC checks from `main` with their tests.
Owner decisions needed: commit and push; ESLint and Playwright (pipeline §7).

---

# Shift handoff — 2026-11-23, night (Bahrain) — Developer 1

Branch: `opsx-next` working tree (docs and `prototype/` uncommitted); no rebuild branch
Base commit: `main` `0d33fee` (GitHub = server; local `/home/stone/OpsX` is older, `7c2e3e7`) · `opsx-next` `825bc16`
Goal for this shift: owner's direction "reshape the existing OpsX, keep everything": explore the live platform, one
complete connected prototype on real lab data, a repository map. No feature code, no AWS change.
Completed: `PLATFORM_EXPLORATION.md` (every page and tab of the live lab OpsX, read-only); `FEATURE_PARITY.md`
108 → 116 rows, §11a; `docs/architecture/REPOSITORY_MAP.md` (features → web, server, API, tables, tests; runtime;
recipes); `prototype/` (one connected app, 8 workspaces, 30 pages) published at
https://claude.ai/artifact/MSwiV3FNxPustUZc1RCUDV; `DECISIONS_FOR_APPROVAL.md` A1 note; `OPEN_ISSUES.md` Q4 closed,
R8–R10, Q7.
Actual UX/demo result: the prototype opens on the shift overview; every number is from the lab capture (23 Nov
20:37 UTC), labelled; views not captured say so.
Tests run and results: headless server-render of all 121 prototype routes × 4 role/customer combinations: 0 errors,
no "undefined"/"NaN" in output (`render-test.js` in the session scratchpad, React 19 from `node_modules`).
Not tested / uncertain: visual check of the published page (the browser pane can't open claude.ai); the owner
declined a full snapshot download, so the prototype uses a curated extract (`prototype/data.js`).
Open risks or blockers: R1–R10.
Files that must not be edited concurrently: `prototype/*.js` (one app), `docs/rebuild/FEATURE_PARITY.md`.
Exact next task: owner reviews the prototype; then the decisions review (A1 first, given Q7).
Owner decisions needed: Q7 (rebuild base), A1–A7, B1–B6, D1–D5.

---

# Shift handoff — 2026-11-23, later (Bahrain) — Developer 1

Branch: `opsx-next` working tree (docs uncommitted); no rebuild branch
Base commit: `main` `0d33fee` (= the server) · `opsx-next` `825bc16`
Goal for this shift: the owner's Gate 0 review: parity and gap analysis, full prototypes, integration transition,
one connected workflow on a real problem, decisions for approval. No feature code.
Completed: `FEATURE_PARITY.md` (108 rows), `INTEGRATION_TRANSITION.md`, `DECISIONS_FOR_APPROVAL.md`, `GATE0_REPORT.md`
§9, `OPEN_ISSUES.md` R6–R7, Q4–Q6; prototypes v15 (7 boards).
Actual UX/demo result: boards linked; the connected workflow follows the 5 Nov lab run (FYODOR-L) from Command Center
to verified recovery. Lab facts carry dated LAB chips; the rest is illustrative.
Tests run and results: headless check of all 7 boards (renders, every button clicked, every template value resolves,
no broken links): pass. Parity counts recomputed from the table.
Not tested / uncertain: visual check in a browser (the pane needed a claude.ai sign-in); which notification and
automation connections exist on the server (Q4).
Open risks or blockers: R1–R7.
Files that must not be edited concurrently: `docs/rebuild/FEATURE_PARITY.md` (the Platform map board is generated
from it).
Exact next task: owner reviews the revision; on approval, create `rebuild/unified-soc-platform` from `825bc16`, commit
`docs/rebuild/`, start G2 with the Splunk connector port and its tests.
Owner decisions needed: `DECISIONS_FOR_APPROVAL.md` A1–A7, B1–B6, questions D1–D5.

---

# Shift handoff — 2026-11-23 (Bahrain) — Developer 1

Branch: `opsx-next` working tree (Gate 0 docs uncommitted); no rebuild branch yet
Base commit: `main` `0d33fee` · `opsx-next` `825bc16`
Goal for this shift: Gate 0 (audit both branches, register, recommendation, domain model, design system, prototypes,
handoff system), no feature code.
Completed: `docs/rebuild/GATE0_REPORT.md`, `FEATURE_REGISTER.md`, `ARCHITECTURE.md`, `DESIGN_SYSTEM.md`,
`PRODUCT_CHARTER.md`, `MASTER_PLAN.md`, `DECISIONS.md`, `OPEN_ISSUES.md`, this file; prototypes at
https://claude.ai/artifact/CZVox8LYZEXZjM4qmTCF7f (Command Center → Investigation Room → Customer 360° →
Resource 360°, illustrative data). Re-themed on owner direction with the old platform's palette and fonts (`main`
`styles.css`) and meaningful motion (`DESIGN_SYSTEM.md` §1b).
Actual UX/demo result: prototypes clickable and linked; not yet task-tested with engineers.
Tests run and results: `main` server 529/529, web 14/14 (web build blocked by a case-insensitive scratch folder);
`opsx-next` unit 126, integration 75, smoke 32.
Not tested / uncertain: the server's actual branch and unpushed work; nothing live re-checked since 18 Nov.
Open risks or blockers: see `OPEN_ISSUES.md` R1–R5.
Files that must not be edited concurrently: none yet (no code changes).
Exact next task: owner reviews Gate 0; then create `rebuild/unified-soc-platform` from `825bc16` and start Gate 1
prototype iteration from the owner's comments.
Owner decisions needed: `MASTER_PLAN.md` decisions 1–8; `OPEN_ISSUES.md` Q1, Q3.
