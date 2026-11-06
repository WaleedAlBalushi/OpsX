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

- **Topology in two views.** The customer's Topology tab shows the log route and, separately, how resources relate. Each
  source says how OpsX knows it: monitored, or observed. A host shows every index it reports to, and its log types with
  pattern and check. A Splunk server shows what depends on it.
- **Recorded stages.** A person records a collector, VPN or network stage once (`recorded_dependencies`, the one new
  table, because nothing else could hold it). It shows dashed, with health unknown.
- **Reporting gaps report.** `GET /api/reports/gaps`: which sources stopped, when, for how long, the confirmed cause and
  whether recovery is verified, for 7 or 30 days, with CSV. OpsX's own read failures are counted apart.
- **Estimates.** Today's ingestion at the current pace (after 4 hours of the day), and days until disk reaches Splunk's
  minimum free space (at least 3 days of points and a clear trend). Both return nothing when data can't support them,
  and both are labelled as estimates.
- **Overview "What changed".** Problems opened and recovered in the last 24 hours.
- **Customer page.** The monitoring states appear for that customer.
- **Change Approval** links to the problem's situation.
- **One staleness rule** on the server (`states.ts`), used by Overview, coverage, views and baseline.

## Already existed, kept

Group approval by log type, and the list of learned log types with the reason each isn't watched.

## Tests

Server 263, web 13 (forecast tests added), smoke 174, both builds clean. All 28 routes opened in a real browser at
1440 and 390 px on a temporary empty stack: no console errors, no page overflow. Topology with real Splunk data was not
checked in a browser.

## Not done yet

- Rules are proven on test profiles only. Real customer data may need the 30% and 70% values tuned.
- The dependency map (all customers) doesn't show recorded stages yet; the customer Topology tab does.
- Inferred links aren't drawn.
- Lab failure tests on the connected Splunk.
- Second Splunk.
