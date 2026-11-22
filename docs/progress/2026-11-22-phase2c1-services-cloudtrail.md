# 2026-11-22 · Phase 2c (part 1): more AWS services and CloudTrail change detection

Status: **built and verified without AWS**. Cost Intelligence (2c part 2) and the 7-day measurement are next.

## Built

| Area | Delivered |
|---|---|
| Collectors (ported unchanged from OpsX v2 `collectors/services.ts`, with tests) | Load balancers + target groups (listener → target group → target, target health as status), Auto Scaling groups, RDS instances and clusters, Lambda functions (environment variable names only, never values), S3 bucket metadata, Resource Explorer long tail as "seen, not modelled" (its skip list trimmed to the types OpsX Next really reads) |
| Region classes | The new types count as workload, so a Region with only RDS or Lambda isn't treated as empty |
| CloudTrail (ported pure parts + new storage) | `normalizeEvent` (actor, action, resources, time, outcome, source IP; never user agent or request parameters) and `collectorsFor` unchanged. New: `trailWindow` (first hour, then cursor − 15 min overlap, ≤ 24 h back), paged `lookupWrites` (write events only, < 2 req/s, ≤ 500 events per poll, skips its own LookupEvents), poll every 5 / 15 / 30 min for active / quiet / empty Regions (D10 C2) |
| Schema `0004_aws_cloudtrail` | `aws_cloudtrail_events` (90-day retention, GIN index on resources), `aws_trail_cursor`, `aws_coverage.refresh_requested_at`; RLS forced |
| Targeted re-reads | A new write event marks the owning collector × Region; the next cycle re-reads only that collector. The cursor moves only after a complete window |
| Doctor | Adds a `cloudtrail:LookupEvents` probe per Region |
| Resource page | "Recent API calls naming this resource" (event, time, actor, accepted / refused with error code), labelled as calls, not proof of the change |

## Verified

Unit 69/69 (incl. ported CloudTrail and service-collector tests, window and paging rules), integration 45/45 (incl.
API calls matched by resource ID, refused calls keep their error code), smoke 23/23 on a fresh stack.

## Needs the owner

The generated `OpsX-ReadOnly` policy now includes the new read actions (ELB, Auto Scaling, RDS, Lambda, S3 bucket
listing, Resource Explorer, CloudTrail LookupEvents). If the role was deployed before this change, redeploy the
CloudFormation template from the connection's Setup tab; until then the doctor and coverage show those reads as
*Denied*, with the missing action.
