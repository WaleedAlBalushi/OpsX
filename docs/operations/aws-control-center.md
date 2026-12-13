# AWS Control Center: changing AWS from OpsX

Design: [operations](../automation/operations.md) · decision: ADR-0010. OpsX reads AWS with its read-only role. To change
anything it needs a **second role per account** (the change role), assumed only by the `operator` container, plus at
least one **operation policy**. Without both, every action is shown as not available.

## What it can do (routine tier)

| Action | On | Risk | Success means (read back from AWS) |
|---|---|---|---|
| Start instance | EC2 instance, stopped | low | state `running` within 10 min |
| Stop instance | EC2 instance, running | medium | state `stopped` within 15 min |
| Reboot instance | EC2 instance, running | medium | running, both status checks passing ≥ 1 min after the request (EC2 has no "last rebooted" field) |
| Add or change tags | EC2 instance, EBS volume | low | every requested tag has the requested value |
| Create snapshot | EBS volume | low | snapshot `completed` within 2 h (crash-consistent; a restore test is the proof it can be recovered) |

Resources tagged `Environment` = `prod` / `production` are one risk level higher. High risk always needs one
approver; critical two. Nobody approves their own request.

## Set up (admin, once per account)

<!-- diagram: integrations/aws-management -->
```mermaid
%% Purpose: from an account OpsX only reads to approved changes, without pasting a role, and where each step is proven.
sequenceDiagram
  autonumber
  actor A as OpsX admin
  participant O as OpsX
  participant S as AWS CloudShell, administrator
  participant W as AWS IAM and EC2
  actor L as SOC lead
  A->>O: Accounts › Enable management
  O->>W: GetCallerIdentity: which role am I?
  alt OpsX has no AWS role
    O-->>A: says so, shows no command
  else it has one
    O-->>A: one command: template, that role, this account's Regions
  end
  A->>S: paste it
  S->>S: right account? shows what it creates, asks
  S->>W: stack OpsX-Manage-…: role OpsX-Operator-Routine-…
  loop every 10 seconds while the page is open
    O->>W: AssumeRole with the external id
  end
  O->>W: Start, Stop, Reboot, CreateTags, CreateSnapshot with DryRun
  W-->>O: allowed or not, and nothing happens
  O->>O: registers the role, adds one rule: approval needed
  Note over O,L: From now on a change can be requested. Reading never stopped.
  A->>O: request: stop an instance
  L->>O: approves
  O->>W: StopInstances, then reads the state back
```

<sub>Source: [aws-management.mmd](../diagrams/integrations/aws-management.mmd) · [SVG](../diagrams/integrations/aws-management.svg)</sub>
<!-- /diagram -->

1. **Cloud › Accounts › the account › Enable management** › *Copy the command*.
2. Paste it in **AWS CloudShell**, signed in as an administrator of that account. It checks the account, says what it creates and asks. It creates the stack `OpsX-Manage-<id>` with one role for the routine actions, only in the account's Regions, only usable by the role OpsX runs as.
3. Nothing to copy back. The page looks every 10 seconds, signs in with the role, asks AWS with `DryRun` whether each action is allowed, and adds one rule: these actions may be requested in this account, and **another person approves each one**.

A new account can do this in one go: the connection command asks *Let OpsX manage EC2 here?*

| You want | Do |
|---|---|
| Resizing, volumes, security-group rules too | Tick it on the same page before copying. It is a second role; you can add it later |
| Engineers start a lab instance without approval | *Policies and approvals* › add *Allow* for the actions and the account, and remove the rule made by step 3 |
| The management roles gone | Delete the stack `OpsX-Manage-<id>` in AWS, or switch the role off under *Policies and approvals*. Reading goes on |
| Restore tests and deployments (*build* tier) | By hand: *Policies and approvals* › *Add a change connection* shows the policies to create, with the real principal |

| Message | Meaning |
|---|---|
| OpsX has no AWS role of its own yet | No account can trust it. Run *Add connection* in the AWS account where the OpsX server runs |
| No management role answers yet | The command wasn't run, ran in another account, or AWS needs a minute. The page keeps looking |
| OpsX runs in another account | Its role there also needs `sts:AssumeRole` on the role shown. Your organization's policies may forbid it; OpsX says what AWS answered |
| signs in, but AWS refuses ec2:… | An organization policy or permission boundary takes the right away. Nothing else is affected |

Switching a role off or pausing all operations stops new work at once; an operation already sending its request finishes that call.

## Use

**An EC2 instance:** open its page (Cloud › Resources, the map, or a server's page). **Start**, **Stop** and **Reboot** stand
right under its name and state. The page asks AWS for the state when it opens, so it offers what fits now:

| State in AWS | Offered |
|---|---|
| Running | Stop, Reboot |
| Stopped | Start |
| Starting, stopping | Nothing yet; the state is read every 5 seconds until it settles |
| An operation is open | That operation, with its status; a click opens it, an approver approves it there |

If a button is off, the line under it says why: no change role, no policy, paused, or **OpsX itself runs on this instance**.
OpsX never stops, reboots or resizes its own server, whoever asks. People with the Viewer role don't see the buttons.

![Stop and Reboot under the instance's name and state](../images/aws-instance.png)

<sub>Invented test data.</sub>

**Everything else** (tags, size, image, volumes, rules): the resource's page › **Actions** › **Preview**.

The preview reads AWS live and shows the current state, what will change, risk, cost note, warnings and whether approval
is needed. Requesting creates an operation; approvers
see it in **Changes › Operations queue** (`/aws/operations`). Each step, the before/after and the result go to the
Activity Log, and the CloudTrail call shows as session `opsx-op-<number>` linked to the operation.

## Results

| Result | Meaning |
|---|---|
| Verified | AWS shows the expected state |
| Failed | AWS refused (nothing happened), the resource changed since the preview, the policy no longer allows it, or the read-back shows it didn't happen |
| Result unknown | No clear answer from AWS, or the expected state wasn't seen in time. AWS may have acted: check the resource and the Activity Log. OpsX never retries a reboot |

## Live check (first time, on a throwaway instance)

The whole path runs without AWS in `deploy/test-ec2-operations.sh`. Once per account, try the real one:

Create a `t3.micro` for the test only (never a server that carries data), let discovery find it,
then: tags → stop → start → reboot → snapshot of its volume. Expect each to end **Verified**, each CloudTrail event to
show `opsx-op-<n>`, and the Activity Log to hold request, result and the matching AWS call. Terminate the instance
and delete the snapshot by hand afterwards (OpsX has no delete action).

## Tiers (one role each, created the same way)

| Tier | Role | Actions |
|---|---|---|
| routine | `OpsX-Operator-Routine` | start, stop, reboot, tags, snapshot, machine image |
| modify | `OpsX-Operator-Modify` | change instance type, volume size/type, attach, detach, security-group rules |
| build | `OpsX-Operator-Build` + `OpsX-CloudFormation-Deploy` | restore test, copy snapshot/image to another Region, share image, deploy templates |

- **Build** deletes only volumes tagged `opsx:restore-test = true` (IAM condition), uses CloudFormation only on stacks
  named `opsx-*`, and can pass only the deploy role, only to CloudFormation. The deploy role holds the EC2 create/delete
  permissions templates need (and rollbacks use); CloudFormation uses it for OpsX stacks only.
- **Critical** (opening a port to `0.0.0.0/0` or `::/0`, preparing or executing a failover): two approvers, each
  typing their current password; the requester can't approve.

## Backup & Recovery, Templates & Migration

- **Protection** shows per volume: no backup / backed up, never restore-tested / recovery verified. A restore test
  (snapshot › Actions) creates a volume from the snapshot, waits until AWS says it is usable, deletes it, and records the
  result. It proves the snapshot restores, not that the application on it starts: that's what a drill proves.
- **Templates** are generated from one discovered VPC (network, routes, security groups, instances). NAT gateways,
  endpoints, peering, VPNs, load balancers, databases, IAM roles and addresses are listed as manual steps. Templates
  over 51,200 bytes (CloudFormation's inline limit) are refused: split the VPC.
- **Clone plans**: image each instance → copy to the target Region → share with the target account → deploy the
  template there (image parameters filled from the finished steps). Each step is an operation; the source is never
  changed. Encrypted images need a customer-managed KMS key shared with the target account.
- **Recovery plans**: RPO/RTO objectives, readiness checks (template, copies in the DR Region newer than the RPO,
  build connection, last drill), and drills recorded with real times. Readiness is "unknown" while OpsX doesn't read
  the DR Region. Nothing ever fails over by itself.
- **Portability** is a read-only assessment. Moves to Azure, GCP or VMware use those providers' own migration
  services; OpsX prepares the AWS side.
