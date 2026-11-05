# 2026-11-03 · M4 part 2 · Assurance KPIs

**Question it answers:** "How fast do we detect, take and fix problems, and how much visibility did customers
lose?" — the goals in ROADMAP §4 measured from OpsX's own records, no estimates. Agreed with the user on 2026-11-03.

## What was built

| KPI | Measured as | Target |
|---|---|---|
| MTTD (time to detect) | A reporting alarm's problem start (the source's last event, recorded when the alarm opens) → alarm opened | The source's level limit + one check (1 min Critical/High, 5 min others) |
| MTTA (time to acknowledge) | Situation opened → acknowledged | 15 min for Critical/High sources and Splunk/access problems, 1 h otherwise |
| MTTR (time to recover) | Situation opened → verified recovery | Shown with its 90th percentile |
| Blind time | Source-minutes from problem start to recovery, clipped to the month | — |
| Visibility | 1 − blind ÷ watched source-minutes (Not watched excluded) | — |
| How situations ended | Verified recovery · closed not verified · still open | — |

| Part | Where |
|---|---|
| KPI rules (pure, tested) | `server/src/assurance/kpis.ts`, `kpis.test.ts` |
| Problem start recorded on reporting alarms | `issues.problem_started_at`, `runner.ts` |
| API `GET /api/kpis?customerId=&month=YYYY-MM` with a 6-month trend; finished months served from a frozen snapshot | `server/src/assurance/kpis.controller.ts` |
| Worker job `kpi-snapshots` (daily): freezes last month for all customers and each customer | `worker.ts`, `kpi_snapshots` |
| Page **Assurance KPIs** (sidebar, Act): month picker (UTC), four KPI cards, MTTD trend, most blind sources, MTTD by level, how situations ended, method line | `web/src/pages/Kpis.tsx` |
| Monthly service report: new "Assurance KPIs" section | `web/src/pages/Reports.tsx` |
| Migration | `server/migrations/202611051000_assurance_kpis.sql` |

MTTD is measured for alarms opened from this update on (earlier alarms did not record their problem start).

## Verified

- Unit tests: 177 passed (new: average and p90, MTTD and its target, MTTA/MTTR per situation with merged ones not
  counted twice, blind time clipped to the month, visibility, month ranges).
- Smoke test: 155 passed, 0 failed (new: KPIs for all and one customer with trend, bad and future month refused,
  sign-in required).
- Live check on the temporary local Splunk (firewall fw3 stopped, acknowledged, resumed):

| KPI | OpsX | Real timeline |
|---|---|---|
| MTTD | 6.2 min, within target | last event 08:36:26 → alarm 08:42:35 |
| MTTA | 1.6 min, within 15 min | alarm 08:42:35 → acknowledged 08:44:08 |
| MTTR | 4.1 min | alarm → verified recovery ~08:46:40 |
| Blind time | 10 min (fw3) | 08:36 → 08:46 |
| Snapshot | October 2026 frozen and served as a snapshot | — |
| Pages | Assurance KPIs, Reports: no errors, no overflow at 1440 px (dark, light) and 390 px | — |

Also seen: fw2, which had paused 8 min earlier, was proposed **High** instead of Critical — the level rule lowering a
level whose normal pauses would not fit.
