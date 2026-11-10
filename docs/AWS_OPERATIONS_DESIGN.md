# AWS Operations: design for review

> **Next:** the account-wide expansion (full discovery, coverage, auto topology, cost, security and IAM) is proposed in
> [AWS_ACCOUNT_INTELLIGENCE_PLAN.md](AWS_ACCOUNT_INTELLIGENCE_PLAN.md) (approved 2026-11-10; A1 built).

**Status:** Stage 4a built 2026-11-07 on `rebuild/v2` (approved; lab account in `eu-north-1`, OpsX on EC2 with the
instance role `OpsX-EC2-Role`). Validation on the Stockholm lab pending: see "Stage 4a as built" at the end. AWS facts marked **(verified)** were checked against AWS docs on
2026-11-06. The rest are from general knowledge and need checking when the connector is built.

## What it answers

Which AWS resources do we manage or depend on? Where are they? How are they configured and connected? What evidence
exists about their health? What changed before a problem started?

Splunk Operations asks whether Splunk works, wherever it runs. AWS Operations asks what exists in AWS. They meet in
Topology and in investigations.

## One system

```text
Connections → Discovery → Technical Expectations → Observations → Assurance Results → Issues → Investigations → Recovery → Reports
```

AWS is a second evidence source for that chain. No second issue engine, health definition or inventory.

| Existing part | AWS use |
|---|---|
| `connections` (kind `aws` already exists) | One row per account and role |
| `discovered_facts` | AWS resources as facts, keeping source time and observed time |
| `baseline_items` | An engineer approves what is expected. Discovery alone never makes something expected |
| `assurance_results`, `issues` | New check kinds, same conditions and same recovery rule |
| Topology model | `ec2_instance`, `ebs_volume`, `vpc`, `aws_region` kinds exist for recorded items. Discovered ones add typed links |

## Resource model

Added only when each stage is approved.

| Table | Purpose |
|---|---|
| `aws_accounts` | Account ID, label, the role to assume, monitored Regions |
| `aws_account_customers` | Which customers and environments relate to an account. Many-to-many: one account is not one customer |
| `aws_resources` | Normalized resource: account, Region, type, ARN or ID, name, tags, raw configuration, source time, observed time |
| `aws_resource_links` | Typed links: instance uses volume, instance in subnet, subnet in VPC |
| `aws_metrics` | Bounded CloudWatch samples for charts, with a retention limit |
| `aws_events` | Alarms, Health events and CloudTrail changes, with source time |

## Evidence by service

| Source | Calls | Tells us | Doesn't tell us |
|---|---|---|---|
| EC2 | `DescribeInstances`, `DescribeInstanceStatus`, `DescribeVolumes` | State, status checks, type, placement, attachments | Whether Splunk works |
| CloudWatch | `GetMetricData`, `ListMetrics`, `DescribeAlarms` | CPU, network, disk activity, EBS metrics, alarm state | Memory and filesystem use, without the agent |
| CloudWatch Agent metrics | `GetMetricData` | Memory, filesystem use | Anything, if the agent isn't installed |
| VPC | `DescribeVpcs`, `DescribeSubnets`, `DescribeRouteTables`, `DescribeInternetGateways`, `DescribeNatGateways`, `DescribeSecurityGroups`, `DescribeNetworkAcls`, `DescribeNetworkInterfaces`, `DescribeVpnConnections`, `DescribeVpcPeeringConnections`, `DescribeVpcEndpoints` | Configuration and relationships | That traffic really flows |
| VPC Flow Logs | Only if available and approved | Measured traffic | Cost and access are a separate decision |
| AWS Health | `DescribeEvents`, then `DescribeEventDetails`, `DescribeAffectedEntities` | Provider events | **(verified)** Needs a qualifying AWS Support plan. Otherwise `SubscriptionRequiredException`, shown as Not available. Plan names differ across AWS docs, so check the account's plan |
| CloudTrail | `LookupEvents` | **(verified)** 90 days of management events per Region | Older events need a trail or CloudTrail Lake. **(verified)** Limited to 2 requests per second, per account, per Region |

## Connection design

- **Identity:** a read-only IAM role in each account, assumed through `sts:AssumeRole` with an external ID. Temporary
  credentials only. No long-lived access keys if OpsX runs where it can hold an identity of its own.
- **Where OpsX runs:** still to be decided by Beyon. On AWS it uses an instance role. On-premises needs a separate
  decision about how it gets its first identity, and that needs its own security review.
- **Permissions:** an explicit allow-list of the calls above. No `*`, no `Get*` on data services, no S3 object reads.
- **Doctor:** the same six-step idea as Splunk: reach the endpoint, assume the role, confirm the account, test each
  permission, test each Region, and report each missing permission with its fix.
- **Secrets:** role ARN and external ID in the existing encrypted store. Never returned by the API or logged.

### Polling and cost

| Evidence | Interval | Why |
|---|---|---|
| Inventory | 15 min | Configuration changes slowly |
| Instance status, alarms | 5 min | Matches the Splunk check rhythm |
| Metrics | 5 min, batched by `GetMetricData` | CloudWatch charges per metric requested. Limits per account are needed |
| CloudTrail | 5 min, under the 2 requests per second limit | Only for the event names listed |
| Health | 15 min, only if the plan allows | |

Each AWS job has its own budget and timeout. A slow or failed AWS read never delays Splunk checks.

## Security boundaries

- **Strictly read-only.** No start, stop, security group change, deployment, VPN change or remediation, in any stage.
- Only accounts and Regions an engineer registered and an owner approved.
- Discovered resources stay separate from what people recorded.
- CloudTrail events can name people and addresses. Keep only the fields needed, with a retention limit, and only show
  them to signed-in users.
- Every connection change is audited.
- The AWS SDK adds a new dependency. It gets a security review before it is added.

## How conclusions stay honest

| Evidence | OpsX may say | OpsX must not say |
|---|---|---|
| AWS read failed | AWS evidence unavailable, health unknown | The server is down |
| EC2 healthy, Splunk failing | The instance is healthy and Splunk's problem stays open | Splunk is healthy |
| EC2 failed, telemetry stopped together | Instance failure is a probable explanation, with both times | Confirmed cause |
| Telemetry stopped, EC2 healthy | The instance isn't shown as the cause | The source is at fault |
| Several instances unhealthy in a Region | N resources affected | A Region outage, unless AWS Health says so |
| Security group changed near a failure | A change happened at this time | The change caused it |
| Route table allows a path | Configured path exists | The path works |

Network views keep three layers apart: **Configured**, **Measured** and **Inferred**.

## Experience

Screens are built at `/aws`: Overview, Accounts & Regions, EC2 & Compute, VPC & Networking, Storage & EBS, Cloud Monitoring,
Change Timeline. Each shows what it will show, the evidence it needs and what it can't prove. They show no sample
numbers. The investigation page already has EC2, CloudWatch and AWS change rows, marked Not connected.

The geographic Region view waits for real inventory. Resources appear only when known.

## Stages

| Stage | Scope | Gate |
|---|---|---|
| 4a | Lab account: role, doctor, Accounts & Regions, EC2, CloudWatch, EBS | **Approval of this design and the IAM policy** |
| 4b | VPC and networking | Result of 4a, then approval |
| 5 | Issues, Topology, customer views, Reports, What Changed | 4a evidence is reliable |
| 6 | Validation: integration down, EC2 problem, Splunk failure with and without AWS evidence | Each test that changes a resource needs its own approval |

## Decisions needed before 4a

1. Which AWS account is the authorized lab account, and who creates the role?
2. Where will OpsX run: AWS or on-premises? This sets how it gets its identity.
3. Which Regions are in scope?
4. Does the account have a Support plan that allows the AWS Health API?
5. Is the CloudWatch Agent installed on the Splunk instances?
6. May OpsX store CloudTrail fields that name people, and for how long?
7. What monthly CloudWatch API cost is acceptable?


## Stage 4a as built (2026-11-07)

**Code:** `server/src/aws/` (`client.ts` auth and errors, `reads.ts` EC2/EBS/CloudWatch reads, `doctor.ts`, `inventory.ts`
worker reads, `aws.controller.ts` API, `selftest.ts` CLI check), migration `202611121000_aws_inventory.sql`, page
`web/src/pages/AwsOperations.tsx`. SDK: `@aws-sdk/client-ec2`, `client-cloudwatch`, `client-sts`, pinned 3.1156.0
(released 2026-10-22). `npm audit` shows no finding from them (the 4 existing findings are in the web framework).

**Authentication (modular):** `default_chain` uses the AWS SDK default chain: on EC2 the instance role through IMDSv2,
elsewhere environment / profile / SSO / web identity, so on-premises needs no code change. `assume_role` starts from
the same chain and calls `sts:AssumeRole` (external ID, 15-min session) for another account. No static keys are asked
for; the doctor warns if it finds long-lived ones. Role ARN and external ID are sealed in `secrets`, never returned.

**Containers and IMDSv2:** OpsX runs in Docker. With IMDSv2 required, a hop limit of 1 can stop containers from
getting the role's credentials; AWS recommends 2 for containers. If the doctor's first step says "no credentials",
raise the hop limit (an AWS change the owner makes, outside OpsX):
`aws ec2 modify-instance-metadata-options --region eu-north-1 --instance-id i-0a828f3c47457b734 --http-put-response-hop-limit 2 --http-tokens required --http-endpoint enabled`

**IAM policy for the role (read-only, 4a only):**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "OpsXStage4aReadOnly",
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "ec2:DescribeInstanceStatus",
        "ec2:DescribeVolumes",
        "cloudwatch:GetMetricData",
        "cloudwatch:ListMetrics",
        "cloudwatch:DescribeAlarms"
      ],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "eu-north-1" } }
    }
  ]
}
```

`sts:GetCallerIdentity` needs no permission. These Describe/List calls don't support resource-level restriction, so the
Region condition is the boundary.

**Doctor:** credentials (kind and lifetime only) → identity (`sts:GetCallerIdentity`) → account matches the registered
ID → each Region → each permission (EC2 by DryRun, CloudWatch by the smallest read). Each missing permission names its
fix.

**Collection:** inventory (instances, volumes) every 15 min; status checks and CloudWatch `CPUUtilization`,
`NetworkIn`, `NetworkOut`, `StatusCheckFailed` (5-min period) every 5 min; metrics kept 14 days. The AWS job runs last
in the worker cycle with a 90 s budget and 10 s request timeouts, and only for accounts whose doctor passed. A failed
read is recorded per Region and part; a resource is marked gone only after a complete listing.

**Not in 4a:** alarms content, AWS Health, CloudTrail, VPC, issues from AWS checks, customer health. A customer is never
shown unhealthy because AWS isn't connected.

**Validate on the lab (read-only):** after `git pull && sg docker -c "cli/opsxctl start"` on the OpsX server:
1. `sg docker -c "cli/opsxctl aws-check eu-north-1 <account-id>"`: doctor steps, instance and volume counts, latest CPU.
2. AWS Operations › Accounts & Regions: connect the account (instance role, `eu-north-1`, account ID), run the doctor,
   then Read now. Check EC2 & Compute, Storage & EBS and Cloud Monitoring against the AWS console.
