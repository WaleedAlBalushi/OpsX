# 2026-11-11 · AWS M5: issues ↔ AWS evidence, what's different since, diagram history

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14, priority 6 (digital twin uses).

## What changed
- **Issues ↔ AWS evidence** (Activity & Investigations, API `GET /aws/correlations`): every OpsX issue (open, or opened
  in the last 7 days) on a Splunk or server connection whose host is an EC2 instance OpsX read (by private IP or
  instance ID). For each: AWS configuration changes and CloudTrail calls on the instance **and what it depends on**
  (volumes, subnet, security groups… through AWS relationships) from 2 h before the issue to 15 min after, alarms in
  ALARM, a failing status check, and AWS Health events overlapping the time. Each item shows its time, minutes from
  the issue, and its AWS source. When nothing is near, it says the cause is likely not visible in AWS configuration.
  Time and relationship proximity only — never a claimed cause.
- **What's different since** (API `GET /aws/compare`): the account now vs 1 / 7 / 30 / 90 days ago — resources added,
  removed and modified (every field, then and now), from the changes OpsX observed. It says where OpsX's history starts.
- **Diagram history:** the architecture diagram can mark what changed in the last day, 7 days or 30 days.
- Module `server/src/aws/investigate.ts` (`compareSince`, `correlateIssues`).

## Tests
- Unit: 3 (net effect per resource; evidence on the instance and its volume with minutes from the issue; nothing near
  → "not visible in AWS"). Server 449, web 14.
- Throwaway stack with test rows: the test issue listed the security-group change and CloudTrail call 30–35 minutes
  before it, the alarm and the AWS Health event; compare listed the two modified resources.
- **Not tested on the real account.**
