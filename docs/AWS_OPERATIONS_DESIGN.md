# AWS Operations: design for review

**Status:** for review, 2026-11-06. The workspace screens exist and show "Not connected". **No AWS connector exists. Nothing
touches an AWS account until this design is approved.** AWS facts marked **(verified)** were checked against AWS docs on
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
