# 2026-10-28 — Telemetry, Infrastructure and Reports pages filled

Built only from data OpsX already collects through the two Splunk connections. No new integration.

| Page | Primary question | Owner API | Shows |
|---|---|---|---|
| Telemetry | Is every customer's data arriving, and within its allowance? | `GET /api/telemetry` | Per customer: allowance bar and Why?, problems first, all sources folded into one line when healthy. Missing or stale result = Unknown |
| Infrastructure | Are the servers behind the service healthy? | `GET /api/infrastructure` | Per Splunk server: health report verdict, CPU, memory, load, disk per mount (free vs Splunk's default 5 GB search minimum) |
| Reports | What did we deliver to this customer on this day, and what proves it? | `GET /api/reports/daily?customerId=&day=` | Customer day (its time zone): % healthy per expectation, worst state, number of results (≈288/day), peak MiB, issues during the day. Print / save as PDF |

## Evidence
- Server resources: `index=_introspection component=Hostwide` (CPU = system + user %, `mem`, `mem_used`,
  `normalized_load_avg_1min`) and `component=Partitions` (`mount_point`, `capacity`, `available`, MB), last 30 min,
  read every 5 min with the health report. Field names from Splunk's platform-instrumentation docs and community
  examples — **not yet recorded from the lab**. Missing fields show "not reported", never 0.
- The 5 GB disk line is Splunk's **default** `minFreeSpace`, not read from the server.
- Reports use stored check results (30 days). A day in progress is marked partial.

## Tested
Unit 90 · smoke 53/53 (new: telemetry, infrastructure, report day boundary for Asia/Bahrain, bad day refused).
Not yet run against the AWS lab or viewed in a browser.

## Next
Playbooks, Change Approval, Lab & Scenarios — see 2026-10-28-playbooks-changes-lab.md.
