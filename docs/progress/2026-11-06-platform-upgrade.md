# 2026-11-06 · Platform upgrade: SOC Engineering focus

**Why:** OpsX had grown into separate management systems. It returns to one job: check each customer's dedicated
Splunk, find hidden failures, explain the evidence and verify recovery. The lab is sample data, so rules must fit any
customer.

## Changed

- **Learning fits any customer.** New pattern `mostly_steady`: events in at least 30% of hours and on at least 70% of
  days, with pauses of its own (quiet nights, weekends, small sources). Its limit comes from its own longest pause plus
  a quarter of it (at least 1 h), at most 96 h. It is stored as a regular item, with no migration. Before this, such
  sources were event-driven, never proposed and never watched for silence.
- **Monitoring states in one place.** `assurance/states.ts` and `GET /api/monitoring-states`: not reporting, cannot be
  evaluated, approved with no working check, waiting for approval, discovered with no decision, reporting. Shown on
  Overview and Monitoring coverage. Approved settings that aren't checked on a schedule are counted apart.
- **Stable alarms.** A Splunk health issue closes after 12 healthy checks (1 hour) instead of 3, so a flipping
  condition stays one open problem. Other issues keep 3.
- **Agreements and packages retired.** Removed: their API, pages, worker job, and Reports and customer readers.
  **Tables and data stay.** Technical baselines are unchanged. Old `/packages` links go to Monitoring coverage.
- **KPIs moved into Reports**, as a tab (`/reports/kpis`). The SLO card left Overview. KPI calculations are unchanged.
- **Accurate wording.** "On promise" is gone. Overview says what is healthy and what can't be verified.
- **Menu:** Work, Assurance, Support, Setup. Every other page stays.
- **Connected workflow:** a situation links to its evidence, topology, change request and report. An issue links to
  its topology and report.

## Already existed, kept

Group approval by log type, and the list of learned log types with the reason each isn't watched.

## Tests

Server 263 (customer profiles in `logtypes.test.ts`, states in `states.test.ts`; 13 retired catalog tests removed),
web 9, smoke 168, both builds clean. Pages were not opened in a browser.

## Not done yet

- Rules are proven on test profiles only. Real customer data may need the 30% and 70% values tuned.
- Topology doesn't show approved, observed and inferred links yet, or a recorded collector or VPN.
- Forecasts for disk and ingestion, when data supports them.
- Lab failure tests on the connected Splunk.
- Second Splunk.
