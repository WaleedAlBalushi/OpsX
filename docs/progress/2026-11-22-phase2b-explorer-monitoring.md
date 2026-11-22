# 2026-11-22 · Phase 2b: Infrastructure Explorer and Monitoring & Health

Status: **built and verified without AWS**; real-data check waits on the lab connection (2a runbook). Not committed yet.

## Built

| Area | Delivered |
|---|---|
| Schema `0003_aws_monitoring` | `aws_metrics` (CPU, network in/out, status-check-failed points), RLS forced, 14-day retention |
| Monitoring reads | Two per-Region tasks, scheduled only where instances exist: `monitor.status` (DescribeInstanceStatus, no per-call charge, every 5 min in active Regions) writes status checks onto the instance row; `monitor.metrics` (GetMetricData, billed per metric) every 15 min asking for the last 20 minutes, 5 min when an instance carries `opsx:monitoring=critical` (D10 C4). Same coverage, back-off and ledger rules as collectors |
| Health model (`@opsx/aws` `instanceHealth`) | Condition (healthy · degraded · broken · not running · unknown) and evidence (fresh · stale · never · denied · failed) kept apart. No fresh status read (≤15 min) → unknown. Impaired check → broken; scheduled AWS event or linked alarm in ALARM → degraded; stopped → not running; initializing → unknown. Every answer lists its reasons |
| API | `GET /aws/resources` (filters + facet counts that ignore their own filter, paging, oldest reading), `GET /aws/resource` (config, tags, links both ways with "not read by OpsX" for unknown ends, changes, coverage of its collector, health, 24 h metric series, linked alarms), `GET /aws/monitoring` (instances worst first, alarms not OK, counts) |
| Web | **Infrastructure Explorer** (KPIs, search, facets, table, quick-look drawer, paging) and its **resource page** (health with reasons, CPU / network charts that break at gaps and never draw missing data, configuration, tags, relationships, changes, raw evidence fold); **Monitoring & Health** (counts, instances with condition + evidence + first reason, alarms not OK). Both areas now marked built |

## Verified

- Unit 58/58 (health rules incl. stale/denied/never → unknown, ported metric parsing and status normalisation).
- Integration 44/44 (new: facets, links resolution, unknown → healthy only with fresh status, stale → unknown,
  other customer's resources absent and 404).
- Smoke 23/23 (new: Explorer and Monitoring show nothing read and nothing healthy without evidence).
- Browser on a throwaway stack with a labelled visual fixture: degraded-by-alarm and not-running instances, a
  40-minute metric gap drawn as a break, empty network series stated as "a gap, not zero".

## Open

- Real data on the lab account (needs the 2a connection).
- 2c: Cost Intelligence, more collectors (ELB, ASG, RDS, Lambda, S3, CloudTrail poll), 7-day measurement.
