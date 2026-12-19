# Phase 2 · AWS Operations (read): short design review

Progress: **2a built** ([note](progress/2026-11-22-phase2a-aws-connections.md)), **2b built**
([note](progress/2026-11-22-phase2b-explorer-monitoring.md)), **2c part 1 built** (services + CloudTrail,
[note](progress/2026-11-22-phase2c1-services-cloudtrail.md)), **2c part 2 built** (Cost Intelligence,
[note](progress/2026-11-22-phase2c2-cost.md)). Left: the live lab check and the 7-day measurement, both waiting on the
owner's AWS sign-in and role deployment ([runbook](runbooks/aws-connect.md)).

Status: **approved 2026-11-22.** Owner decisions: (1) base identity = IAM Identity Center (SSO) profile on the WSL
host, mounted read-only into the discovery worker only, which assumes `OpsX-ReadOnly` with an external ID;
(2) Regions: eu-north-1 for 2a/2b, all enabled Regions for the 7-day measurement in 2c; (3) old and new OpsX
both poll the lab account during Phase 2 (OpsX Next's own cost measured by its ledger). Builds on D10 (cost model) and D4 (tenancy). Nothing writes to AWS in
this phase: every call is Describe / List / Get metadata.

**Acceptance (D12):** real AWS inventory of the lab account with verified data freshness and measured API activity;
ledger-measured cost and CloudTrail event counts meet D10 §3 over 7 days.

## Milestones

| | Builds | Done when (real proof) |
|---|---|---|
| **2a** Connections & discovery core | `aws_connections` per environment (role ARN, OpsX-generated external ID, Region scope); credential provider: base identity → `sts:AssumeRole`, cached per tenant+account+role for 55 min, shared across Regions (C1); doctor (ported); collector framework + registry (ported) with **API call ledger**, daily budgets and backoff for denied / not-subscribed APIs (C7, C8); Region activity classes active / quiet / empty (C2); Temporal schedule per account; coverage table; least-privilege policy + CloudFormation template generated for the owner to deploy; first collectors: EC2 (instances, volumes, snapshots, images, ENIs, EIPs, security groups) and VPC (VPCs, subnets, route tables, IGW, NAT, endpoints, NACLs) | Lab counts match the console; a denied action shows `denied`, never 0; ledger rows exist for every call |
| **2b** Explorer & monitoring | Infrastructure Explorer (faceted table, drawer), resource page, Monitoring & Health: status checks every 5 min (free), metrics every 15 min with 5 min only for resources with an open issue (C4), CloudWatch alarm state (C5), freshness on every view | Lab instances show health with "read N min ago"; a stopped test instance is not shown healthy |
| **2c** Cost & measurement | Cost Intelligence (billing connection, Cost Explorer with a hard daily cap, 1 scheduled refresh/day, budgets, AWS forecast labelled as AWS's); remaining read collectors (ELB, ASG, RDS, Lambda, S3 metadata, CloudTrail poll with targeted re-reads); 7-day ledger report | Numbers match the Billing console; 7-day measured cost and event count vs D10 targets |

Security/IAM views, topology and changes are Phase 3 (with Operations Studio).

## Ported from old OpsX (with tests)

`aws/client.ts` (`classify`, `fixFor`), `denial.ts`, `collectors/types.ts` + `ec2.ts` + `network.ts` + `monitoring.ts`
(+ the rest in 2c), `discovery.ts` (upsert, `gone_at` only after a complete listing, diff, links, coverage),
`policy.ts`, `doctor.ts`. Changes: tenant context on every write, ledger hooks in the call path, cache key change (C1),
Region classes (C2), adaptive intervals (C3), Temporal instead of the in-process scheduler.

## Facts found

- This WSL host has **no AWS CLI, no `~/.aws` profile and no AWS environment variables**: OpsX Next cannot reach AWS
  until a credential path exists (decision 1).
- The old OpsX keeps polling the same lab account; running both adds the two costs for the overlap period.
