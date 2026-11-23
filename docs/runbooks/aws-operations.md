# Let OpsX make approved changes (Operator roles) and run the Phase 3 demo

OpsX Next changes AWS only through **operations**: a preview read through the read-only role → policy and approvals →
precheck (kill switch, resource lock, the resource still as previewed) → the change sent once through an
**Operator role** → a read-back that decides success → evidence. Nothing else in OpsX can write to AWS.

Prerequisite: the account is connected and its doctor passes ([aws-connect.md](aws-connect.md)).

## 1. Deploy the Operator roles (AWS administrator, in the customer account)

| Role | Allows | Phase 3 |
|---|---|---|
| `OpsX-Operator-Routine` | `ec2:StartInstances`, `StopInstances`, `RebootInstances`, `CreateTags`, `CreateSnapshot`, `CreateImage` | offered |
| `OpsX-Operator-Modify` | `ec2:ModifyInstanceAttribute` (instance resize) | offered |

Both are limited to the connection's Regions and carry explicit **Deny** statements: no IAM action on `OpsX-*` roles or
policies, and no `cloudtrail:StopLogging / DeleteTrail / UpdateTrail`, whatever else is allowed. They trust only OpsX's
base identity with the connection's external ID. Nothing in the catalog deletes or terminates anything.

1. The connection's **Setup** tab → *Let OpsX make approved changes* has the CloudFormation template
   (`opsx-operator-roles.json`) and the demo instance template to download.
2. CloudFormation → Create stack → upload it → acknowledge IAM resources → Create.
3. The base identity's permission set must also allow `sts:AssumeRole` on `arn:aws:iam::*:role/OpsX-Operator-*`.

## 2. Enable them in OpsX (Tenant Admin)

Same card: tick the tiers you deployed → **Check and save**. The operations worker assumes each role once (no change
is made) and OpsX enables **exactly the tiers that passed**, showing AWS's error for any that didn't; the result is
recorded as evidence. Untick all and save to turn changes off for the connection.

## 3. Policies and approvals

- A **Security Admin** adds policies in **Operations Studio → Policies**: allow / needs approval / deny, by action
  and environment (the API also takes connection, Region and resource type). No matching rule = denied.
- On top, the **D9 approval matrix** applies as a floor. The environment comes from the resource's `Environment` tag:
  `prod`/`production` = production; `dev`, `test`, `lab`, `staging`, `sandbox`, `qa` = non-production; missing or
  anything else = production.

| Risk \ environment | non-production | production |
|---|---|---|
| low (start, tags, snapshot, image without reboot) | 0 | 0 |
| medium (stop, reboot, resize, image with reboot) | 0 | 1 |

- Every operation is recorded, whether it needed approval or not. The requester can never approve their own request
  (enforced in the database). Admins don't operate unless also bound as Engineer.

## 4. Kill switch (Platform Admin)

**Administration → Operations kill switch** (with a recorded reason): no operation sends anything to AWS while it is
on; waiting operations show *paused* and continue on resume. Already-sent changes are followed to their
read-back, never abandoned.

## 5. Phase 3 demo (D12 acceptance)

1. Deploy the demo instance: `demoInstance` from step 1 (one `t3.micro`, Amazon Linux 2023, in the Region's default
   VPC, which must exist; no key pair, no inbound rule; tagged
   `Name=opsx-demo`, `Environment=lab`, `opsx:test=true`). Cost: the t3.micro hourly price while running plus its 8 GiB
   volume (**verify** current eu-north-1 prices before; delete the stack right after the demo).
2. Wait for discovery to list it (Explorer), open its resource page → **Change…**, then: stop → resize
   (t3.micro → t3.small) → start, each with preview, approval where required, read-back, evidence and its CloudTrail
   events (session `opsx-op-<n>`), all on the operation's page in Operations Studio.
3. Refused-drift: preview, change a tag in the console, request → refused at precheck, nothing sent.
4. Concurrent lock: two requests on the same instance → the second is refused while the first runs.
5. Delete the demo stack (CloudFormation → Delete).

`lab` is non-production, so stop/resize need **no** approval by the matrix. To show the approval path, a Security
Admin adds an `approve` policy for the demo (or the instance is tagged production); a **second OpsX user** with the
Approver role then approves.
