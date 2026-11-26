# Open issues, risks and questions

| # | Item | Kind | Owner | Since |
|---|---|---|---|---|
| ~~Q1~~ | **Answered 23 Nov:** the server (`~/OpsX`) runs `main` at `0d33fee`, clean, in sync with `origin/main`: the audited commit is exactly what is live | Closed | Owner | 23 Nov |
| Q2 | The 8 owner decisions in `MASTER_PLAN.md` | Decision | Owner | 23 Nov |
| Q3 | Who is Developer 2, and do they work from the same GitHub repository? | Question | Owner | 23 Nov |
| R1 | Porting `main`'s assurance (~19k lines) into the new foundation | Risk | Dev 1 | 23 Nov |
| R2 | `opsx-next` has no live verification; needs the server's AWS access or an SSO sign-in | Risk | Owner + Dev 1 | 22 Nov |
| R3 | `main` web build breaks on case-insensitive filesystems (`AwsRegions.tsx` vs `awsRegions.ts`) | Defect (minor) | — | 23 Nov |
| R4 | `opsx-next` `README.md` says "Phase 1": stale | Doc fix | Dev 1 | 23 Nov |
| R5 | Two systems run in parallel during the rebuild | Risk | Owner | 23 Nov |
| R6 | Same AWS change role name and session pattern in `main` and `opsx-next` (`OpsX-Operator-Routine`, `opsx-op-<n>`): clash in one account | Risk | Dev 1 (fix proposed: B6) | 23 Nov |
| R7 | Double load on Splunk 01 (already IOWait warnings) and on AWS APIs while both run; Cost Explorer 20-a-day cap shared | Risk | Dev 1 (B5) | 23 Nov |
| ~~Q4~~ | **Answered 23 Nov (live Connections page):** 5 connections: Splunk 01 – Aster, Splunk-02 – Cedar, AWS lab (read-only, instance role), Lab billing, AWS change (routine). No Slack, email, SSH, SSM or API integration is configured | Closed | — | 23 Nov |
| R8 | Live defects in `main` seen on 23 Nov: one Splunk state shown as Degraded / Failing / Broken on different pages; counts disagree between pages (checks 96/97 vs 100/102, sources 43 vs 69, recoveries 59 vs 204); AWS budget alarm explained as a Splunk health warning; customer filter hides data without saying so; Stop/Reboot in the Resource 360° header. Details: `PLATFORM_EXPLORATION.md` | Defect | Dev 1 (fix in the rebuild) | 23 Nov |
| R9 | Lab scenarios: 14 of the last 15 runs judged "missed", several never finished, none run since 5 Nov; the regression lab proves nothing until rerun | Risk | Dev 1 | 23 Nov |
| R10 | Splunk role `opsx_reader` lacks `license_read`: licence capacity is a blind spot on both Splunk servers | Config (lab) | Owner | 23 Nov |
| ~~Q7~~ | **Answered 24 Nov:** `opsx-next` is the foundation; old OpsX `main` is the functional baseline, ported with its tests. Branch `rebuild/unified-soc-platform` from `825bc16` | Closed | Owner | 23 Nov |
| R11 | OpsX skills (`opsx-*`) live in the old repository's `.claude/skills` and describe `main`'s paths; adapt and copy them into this repository so both developers share them | Tooling | Dev 1 | 24 Nov |
| R12 | Pipeline gaps: no ESLint, no web unit tests (`apps/web`), no automated browser tests (Playwright), no shellcheck or container scan (`DEVELOPMENT_PIPELINE.md` §7) | Tooling | Owner OK for new deps | 24 Nov |
| R14 | **Temporary sign-in switch** `OPSX_DEV_AUTO_LOGIN` (owner's request, 25 Nov): when set, requests without a session act as that user, no password or MFA. Off by default, refused unless `OPSX_BIND` is 127.0.0.1, banner shown while on. Must be unset on the server and the code removed (`server/src/auth/dev-login.ts` and its two call sites, the banner in `web/src/app/AppShell.tsx`, the compose lines) before OpsX is used for anything real | Security | Owner | 25 Nov |
| R13 | `server` dev dependencies: vitest pulls vite 8.3.0–8.3.2 (2 high, 2 moderate advisories), test tooling only, already in `main`. `npm audit fix` crashes on this host (`edgesOut` error with npm 9.2 and 10.9.2); bump vitest by hand in a separate change | Security (dev) | Dev 1 | 24 Nov |
| ~~R15~~ | **Fixed 26 Nov (server + web, needs deploy):** `GET /api/problems/summary` serves the one definition (open, shared, AWS alarms, per customer) from `server/src/assurance/problems.ts`; `/api/portfolio` rows gain `problems` and `/api/overview` gains `counts.open_problems` (the alarm counts stay, named as alarms). Old pages, the palette and the old sidebar use `openOf()`, which says "alarms" until the server is deployed. The SQL was checked on a throwaway Postgres with all migrations. `opsxctl` shows no problem count today, so nothing to change there. Original: the server's `issues.open` / `open_issues` counted alarms | Closed | Dev 2 | 26 Nov |
| ~~R16~~ | **Confirmed and fixed 25 Nov (web):** the lab's AWS budget was both an OpsX alarm and an AWS command center condition and was counted twice. AWS is now counted once, as AWS conditions; AWS alarms stay listed with an "AWS" mark | Closed | Dev 2 | 25 Nov |
| ~~R17~~ | **Fixed 25 Nov (server, needs deploy):** AWS alarms (`issues.key LIKE 'aws:%'`) are marked in the situation analysis; their cause reads "a condition AWS reports on the account … not a Splunk or data-path problem" and they list no Splunk sources as may-be-affected (`server/src/assurance/situations.ts`, `correlate.ts`, test in `situations.test.ts`). Original: | Closed | Dev 2 | 25 Nov |
| R17-old | Server text: the AWS budget situation's probable cause reads "A health warning reported by the Splunk server, with no effect on data arriving shown" (seen live 25 Nov; same family as R8). The cause text comes from the server's situation analysis; it needs an AWS-specific wording there | Defect | Dev 1 or 2 (server) | 25 Nov |
| Q5 | Server instance size, to run both stacks | Question | Owner | 23 Nov |
| Q6 | Decisions A1–A7, B1–B6 in `DECISIONS_FOR_APPROVAL.md` | Decision | Owner | 23 Nov |
