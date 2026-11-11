# 2026-11-11 · AWS M1: seven workspaces, Resource 360°, Overview, CloudWatch alarms

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14, priority 3 (with parts of 6: blast radius, AWS ↔ OpsX links).

## What changed
- **Seven workspaces** (`AWS_TABS`): Overview · Resources & Infrastructure · Architecture & Topology · Security & IAM ·
  Cost & Optimization · Activity & Investigations · Global Accounts & Regions. The old tabs redirect: Networking →
  Resources (category Networking), Infrastructure / Storage / Monitoring → Resources (Compute health, Storage,
  CloudWatch alarms), Changes & History → Activity. Nothing removed: the per-instance metric panel and the Monitoring
  page moved into Resource 360°.
- **Resource 360°** (`/aws/resource/:rowId`, API `GET /aws/resource360/:rowId`, builder `server/src/aws/resource360.ts`):
  one page per resource. Tabs: Summary, Network, Storage, Security & IAM, Health & metrics, Cost, Activity,
  Dependencies. Every fact carries its source: **AWS** (call), **OpsX analysis** (rule), **Inferred**, or **Unknown**
  (reason and the permission it needs). Resource Explorer rows, compute cards, storage links, alarms, the topology
  drawer and the Overview open it.
  - Network: VPC, subnet, AZ, public / private (from the route table), routes, NACL entries, security group rules,
    interfaces, Elastic IP.
  - Storage: every attached volume (size, type, IOPS, throughput, encryption, device).
  - Identity: instance profile → IAM role, attached and inline policies, trust, boundary (effective access not computed).
  - Health: EC2 status, CloudWatch alarms watching it, CPU / network charts. Memory and disk are **Unknown** (EC2 doesn't
    publish them without the CloudWatch Agent; OpsX installs nothing).
  - Cost: the AWS service total it's billed under (labelled as a service total), AWS's own savings recommendations for
    it. Its own cost is **Unknown** (needs Cost Explorer resource-level data, not read).
  - Activity: configuration changes OpsX saw (before / after) and CloudTrail write events naming it, in one timeline.
  - Dependencies: what it depends on, and its potential blast radius over AWS relations (OpsX analysis, up to 4 steps).
  - In OpsX: Splunk / server connections whose host is the instance's private IP (or ID), their customers and open
    issues; reached also through dependencies (a volume → its instance → the Splunk connection → the customer).
- **Overview** (`GET /aws/overview`): visibility (reads complete), instances, alarms in ALARM, exposure, month-to-date
  cost, "Needs attention" (each item labelled AWS or OpsX rule), what exists per category (Complete / Partial / Unknown),
  cost and budgets, changes in 24 h.
- **New AWS read: CloudWatch alarms** (`cloudwatch.alarms`, `cloudwatch:DescribeAlarms`, every 5 min): state, metric,
  threshold, and which resource each alarm watches (from its dimensions). Already in the generated policy's action list.

## Information that comes from AWS
Instances, volumes, alarms, network, IAM, findings, CloudTrail and cost exactly as the collectors read them. OpsX adds
only labelled analysis: subnet tier, blast radius, OpsX connection matching, attention list.

## Tests
- Unit: Resource 360 (6: placement, alarms, OpsX match by IP, blast radius direction, unknown parts, relation
  direction). Server 432, web 14, builds pass.
- Throwaway stack with test rows only (one instance, volume, alarm, denied network reads): Overview, Resource 360°
  (Summary, Network, Dependencies, Activity), alarms list and the old `/aws/compute` redirect rendered as expected.
- Smoke test: see the commit.
- **Not tested on the real Stockholm account** (no AWS access from the dev machine).

## Still missing for the full vision
Cost reconciliation and usage (M2), security changes and impact (M3), Regions world map (M4), history compare and
AWS ↔ Splunk issue correlation timeline (M5). Real-account validation needs the policy attached on `OpsX-EC2-Role`.
