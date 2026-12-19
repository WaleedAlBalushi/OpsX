# 2026-11-10 · AWS Account Intelligence A3: change detection, Changes & History

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §6. Builds on A1 (configuration diff between reads) and A2 (diagram).

## What changed
- **CloudTrail poll** `server/src/aws/cloudtrail.ts`: every 5 minutes per Region, `cloudtrail:LookupEvents` with
  `ReadOnly=false` (write events only), at most 10 pages, 600 ms between pages (under AWS's 2 requests / second).
  A cursor per Region with 15 minutes of overlap for late delivery; events deduplicated by ID; the cursor moves only
  when a window is read to its end.
- **Targeted re-reads:** each successful write event is mapped to the collectors that own what it touched (by
  service and action name, then by the resource IDs it names, e.g. `CreateTags` on `i-…`). It queues one refresh per
  collector and Region, run on the collector's next cycle (about 30 s). A refused call queues nothing (nothing
  changed); unmodelled services are recorded but queue nothing.
- **Still reconciled:** full scheduled reads keep running (network and compute every 15 min), so a missed or late
  event is caught. CloudTrail only makes it sooner and says who called the API.
- **Kept (owner decision 6):** actor, actor type, action, service, resources, time, outcome / error code, source IP,
  for 90 days. Dropped: user agent, request parameters, response elements. Source IP is returned to admins and SOC
  leads only.
- Migration `202611301000_aws_cloudtrail.sql` (`aws_cloudtrail_events`, `aws_trail_cursor`).
- **Policy, doctor, coverage:** `cloudtrail:LookupEvents` is in the generated policy (dropped if the
  "cloudtrail.events" switch is off), a doctor step, and a coverage row per Region.
- **API** `GET /aws/changes?accountId&hours&source&q`: OpsX-observed changes, each linked to the CloudTrail events on
  the same resource in the 2 hours before ("who called what"), and the write events with the inventory resources
  they name.
- **Web** `pages/AwsChanges.tsx`: Changes & History. Filters (account, 24 h / 7 d / 30 d / 90 d, source, search),
  summary tiles (changes, events, CloudTrail reading state), a timeline by day (created / changed / deleted with
  before and after, API calls and refused calls, matched resources open the resource drawer).
- **Diagram:** resources changed in the last 24 hours carry a "Changed in 24 h" badge.

## Honest wording
A change linked to an event shows who called the API on that resource near that time. It is never presented as the
cause of a problem. Without CloudTrail permission, the page says so and changes are still found by the scheduled
re-reads.

## Tests
- Unit: 5 new (event normalisation keeps only the agreed fields and drops user agent / request parameters; refused
  calls; mapping to collectors by action and by resource ID; nothing queued for failures or unmodelled services).
  Server 408 pass. Web build clean.
- Throwaway stack with fixture data and a fake CloudTrail client (test data only): 3 events → 1 targeted refresh,
  duplicates skipped, cursor saved; source IP hidden for an engineer, shown to an admin; a fixture change linked to
  its event; Changes & History page checked. Smoke test 201 / 201.
- Not tested here: real CloudTrail on the Stockholm account.

## Unsupported (later)
EventBridge → SQS push (seconds instead of minutes; needs the owner's approval to set up in the account), AWS Config
history as a third source, data events (S3 object level), CloudTrail Lake / trails older than 90 days.
