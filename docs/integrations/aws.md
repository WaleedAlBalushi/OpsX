# AWS

How OpsX reads AWS accounts, what it concludes, and how it changes something. Set-up: [connect an environment](../operations/connect-environment.md), details: [account intelligence](../operations/aws-account-intelligence.md), [Control Center](../operations/aws-control-center.md).

## 1. Accounts and Regions

An account is one row in `aws_accounts`. Nothing is read until its doctor has passed: credentials, identity, the expected account number, and a probe for each collector.

| Setting | Meaning |
|---|---|
| Regions | All enabled ones minus exclusions, or a list. OpsX never enables a Region |
| Collectors | Each can be switched off |
| Ownership | Dedicated to one customer, shared, or internal |

## 2. Discovery

<!-- diagram: integrations/aws-discovery -->
```mermaid
%% Purpose: how AWS resources are read and kept true.
flowchart TB
  plan["Scheduler: which collector is due,<br/>per account and Region"]
  run["Collector: Describe, List, Get metadata<br/>pages limited"]
  r{"Answer?"}
  full["Complete listing"]
  part["Partial listing"]
  fail["Denied, throttled, not enabled"]
  store["Upsert resources and links;<br/>compare with the last read by hash"]
  gone["Absent from a complete listing:<br/>marked gone, removed after 30 days"]
  cov["Coverage row: what is known,<br/>what isn't, which permission is missing"]
  trail["CloudTrail, every 5 min:<br/>asks for an early read of what changed"]
  first["The first read is the baseline:<br/>it records no change"]
  plan --> run --> r
  r -->|"all pages"| full --> store --> gone
  r -->|"some"| part --> store
  r -->|"none"| fail --> cov
  store --> cov
  trail -.-> plan
  store -.- first
```

<sub>Source: [aws-discovery.mmd](../diagrams/integrations/aws-discovery.mmd) · [SVG](../diagrams/integrations/aws-discovery.svg)</sub>
<!-- /diagram -->

One module per service family in [aws/collectors](../../server/src/aws/collectors/index.ts). A collector names its actions, its interval, a probe and what it returns. The engine ([discovery.ts](../../server/src/aws/discovery.ts)) does the rest: paging limits, storage, links, changes, coverage.

| Family | Reads |
|---|---|
| EC2 | Instances, volumes, snapshots, images, security groups, addresses |
| Network | VPCs, subnets, route tables, gateways, NAT, ACLs, endpoints, peering, transit, VPN, interfaces |
| Services | Load balancers, Auto Scaling, RDS, Lambda, S3 settings, Resource Explorer for the long tail |
| Security | IAM metadata, access key age, CloudTrail trails, Config, KMS, WAF, GuardDuty, Security Hub, Inspector, Access Analyzer |
| Applications | ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront, API Gateway |
| Monitoring | CloudWatch alarms, AWS Health events |
| Organization | Member accounts, as suggestions |

**Four rules keep the inventory true:** a failed read marks nothing gone; only a complete listing marks a resource gone; the first read is a baseline and records no change; what couldn't be read is shown with the missing permission.

**Changes.** CloudTrail is asked every 5 minutes for write events; a matching collector then reads early. CloudTrail is only an accelerator: the scheduled read still finds what it missed. A configuration difference and an API call are two different facts and are never merged into "X did Y" unless CloudTrail says so.

## 3. Sign-in, roles and trust

<!-- diagram: integrations/aws-assume-role -->
```mermaid
%% Purpose: how OpsX gets short credentials for another AWS account.
sequenceDiagram
  autonumber
  participant H as EC2 metadata
  participant O as OpsX process
  participant S as AWS STS
  participant T as Target account role
  participant A as AWS API
  O->>H: credentials of the instance role
  H-->>O: temporary, rotated by AWS
  O->>S: AssumeRole role ARN, external id, session name
  S->>T: does the trust policy name this principal and external id?
  alt no
    S-->>O: AccessDenied, shown with the exact fix
  else yes
    T-->>O: temporary credentials, at most 1 hour
    O->>A: signed call
    A-->>O: answer
  end
  Note over O,A: an operation's session is named opsx-op-nnn, so CloudTrail links each call to its approval
```

<sub>Source: [aws-assume-role.mmd](../diagrams/integrations/aws-assume-role.mmd) · [SVG](../diagrams/integrations/aws-assume-role.svg)</sub>
<!-- /diagram -->

<!-- diagram: integrations/aws-iam-trust -->
```mermaid
%% Purpose: the roles the connection command creates and who may assume each.
flowchart LR
  inst["OpsX server's<br/>instance role"]
  subgraph acc["Connected account · CloudFormation stacks"]
    mon["Monitoring role<br/>read-only, generated from the collectors"]
    bill["Billing role<br/>Cost Explorer, Budgets"]
    chg["Change role per tier<br/>routine, modify, build"]
    dep["Deploy role<br/>used by CloudFormation only"]
    ssm["SSM documents OpsX-*<br/>fixed content"]
  end
  subgraph bk["Backup account · stack OpsX-Backup-Storage"]
    w["Writer: one application's folder,<br/>no delete"]
    r["Reader: one application's folder"]
    m["Maintainer: init, prune, check"]
  end
  inst -->|"AssumeRole + external id"| mon & bill
  inst ==>|"operator only"| chg
  chg -->|"iam:PassRole"| dep
  mon -->|"SendCommand on tagged instances"| ssm
  inst -->|"AssumeRole + customer and server tags"| w & r
  inst -->|"AssumeRole"| m
```

<sub>Source: [aws-iam-trust.mmd](../diagrams/integrations/aws-iam-trust.mmd) · [SVG](../diagrams/integrations/aws-iam-trust.svg)</sub>
<!-- /diagram -->

| Role | Permissions |
|---|---|
| Monitoring | Generated from the collectors that are on ([policy.ts](../../server/src/aws/policy.ts)): no wildcards, no data reads, limited to the Regions in scope. A test refuses any collector action that could read data |
| Billing | Cost Explorer, Budgets, Free Tier, Cost Optimization Hub; `billing:GetCredits` is optional |
| Change, per tier | `routine` (tags, start, stop, reboot, snapshot, image), `modify` (size, volumes, inbound rules), `build` (copies, restore test, CloudFormation on `opsx-*` stacks) |
| Deploy | Only CloudFormation can use it; no IAM, no deletes beyond a rollback |
| Backup writer, reader, maintainer | See [recovery](../recovery/README.md) |

On EC2, OpsX uses its instance role; there are no stored access keys. For another account it assumes a role with an external id. When AWS refuses, OpsX names the cause only if AWS's message does: a missing allow, an explicit deny, a service control policy or a boundary ([denial.ts](../../server/src/aws/denial.ts)). Only a missing allow is fixed by adding a permission.

## 4. What is read, derived, or unknown

| Shown | Source | Kind |
|---|---|---|
| Configuration, state, tags, alarms, findings | AWS APIs | Read |
| Cost, budget, forecast, credits | AWS billing APIs | Read |
| Who changed it | CloudTrail | Read, if recorded |
| Public, private or isolated subnet | Its route table | Derived, as AWS defines it |
| Reachable from the internet | Address, route, ACL and security group together | Derived, never tested |
| What depends on a resource | Links and configuration | Derived |
| Which customer it belongs to | Tag rule, registered server or dedicated account | Derived; the rule is shown |
| Whether traffic really flows | — | **Unknown:** no flow logs are read |
| Memory and disk use inside an instance | Splunk's or the recovery agent's reading, if the host matches | Otherwise unknown |
| What is inside buckets, tables, secrets | — | **Never read** |

## 5. Whose is it?

The first rule that fits decides ([tag-rules.ts](../../server/src/aws/tag-rules.ts)): an approved **tag rule**; a **registered server** on that instance; an account **dedicated** to one customer; an **internal** account. Two rules that name two customers are a conflict, and the resource belongs to neither. Otherwise it is *unassigned*, with the reason.

## 6. The map

[topology.ts](../../server/src/aws/topology.ts) arranges resources as AWS's own diagrams do: account, Region, VPC, zone, subnet. Solid lines are configured relationships. Nothing inferred is drawn as a fact. A resource that changed recently is marked.

## 7. Cost

Cost Explorer charges per request, so every call first takes a unit from a daily budget (default 20). When it is used up, the remaining parts say so. Reading rules: [engineering logic](../engineering/README.md#12-cloud-cost).

## 8. Operations

| Action | Tier | Risk |
|---|---|---|
| Start, stop, reboot an instance | routine | low to high |
| Tags; snapshot; machine image | routine | low |
| Instance type; volume size, type, attach | modify | medium |
| Detach a volume | modify | high |
| Add or remove an inbound rule | modify | medium; open to the internet is critical |
| Copy snapshot or image; restore test; change set | build | low |
| Share an image; run a change set | build | high |

**Start, stop and reboot stand beside the instance's name** on its page and follow the state AWS reports at that moment ([how](../automation/operations.md#what-a-page-offers)). OpsX's own server is never offered.

In production each is one level higher. Tags, stop and reboot always need an approver. The path from request to result: [operations](../automation/operations.md). There is no delete action.

**Set up:** *Cloud › Accounts › Enable management* gives one command for CloudShell; OpsX finds and checks the role by itself ([how](../operations/aws-control-center.md#set-up-admin-once-per-account)). The trust policy always names the role AWS says OpsX runs as.

## 9. When something is missing

| You see | Meaning | Do |
|---|---|---|
| Collector isn't running | No heartbeat | `cli/opsxctl logs aws-collector` |
| Missing permission, with an action | The role lacks it | Run the connection command again: it updates the role |
| Not enabled | The service is off in that account | Nothing, or enable it in AWS |
| Refused by a service control policy | The organization forbids it | Only the organization's administrator can change that |
| No permission for credits | `billing:GetCredits` is missing | Add it to the billing role |

`cli/opsxctl aws-check <region>` tests credentials and every collector from inside the container.

## 10. Limits

- AWS only. One partition (`aws`).
- No flow logs, no effective-permission analysis, no reachability test.
- Change history starts at the first read.
- Cost Explorer data is up to a day late; that is AWS's delay and is shown.
