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
- **Browser checks on real lab data, read only:**
  - Run `web/scripts/readonly-proxy.ps1` on the Windows PC with the Termius tunnel to the server on `localhost:15180`.
  - Open `http://localhost:5190` after `cd web && npm run build`.
  - The proxy serves the new build and passes **GET only** to the server; every other method gets 405.

## Milestones

| # | Workspace | Status | Notes |
|---|---|---|---|
| 1 | Shell, navigation, design system, Command Center | **Locally Verified**, 24 Nov | See below |
| 2 | Customers & Services (Customer 360°, telemetry, ingestion, baselines) | Next | |
| 3 | Investigations (alarms, situations, Why page, playbooks, delivery) | Planned | |
| 4 | Infrastructure & Cloud (Splunk, AWS, topology, Resource 360°) | Planned | |
| 5 | Changes & Automation (change requests, AWS operations, workflows) | Planned | |
| 6 | Backup & Recovery | Planned | |
| 7 | Reports & Evidence (reports, KPIs, activity) | Planned | |
| 8 | Administration (connections, users, platform, lab, account) | Planned | |
| 9 | Remove the old shell, old building blocks and `/classic/*` | After 2–8 are accepted | Owner's OK before deleting |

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
- Telemetry counts differ between the Command Center and the Telemetry page: checks vs sources (R8, part 2), for milestone 2.
- The old customer cards (14-day strip, licence) appear on Customers, not on the Command Center.
