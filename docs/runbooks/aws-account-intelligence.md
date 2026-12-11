# AWS Account Intelligence: set up and check (A1 onward)

Read-only. OpsX never changes anything in AWS, never enables a Region or a service, and never reads data, secrets,
object contents or log contents. Design: [AWS_ACCOUNT_INTELLIGENCE_PLAN.md](../AWS_ACCOUNT_INTELLIGENCE_PLAN.md).

## On the OpsX server (lab: Stockholm, `eu-north-1`)

1. Update and start (starts the new `aws-collector` container too):
   ```bash
   cd ~/OpsX && git pull && sg docker -c "cli/opsxctl start"
   ```
2. Give the OpsX role the new read-only policy. In OpsX: **AWS Operations › Accounts & Regions**, open the account,
   **Read-only IAM policy for this scope › Show policy › Copy policy JSON**. In the AWS console: IAM › Roles ›
   `OpsX-EC2-Role` › the OpsX policy › Edit › JSON › paste › Save. (This is an owner change in AWS, outside OpsX.)
   If AWS refuses any read, the account shows a **Permissions to add** card: each refused read, the action AWS
   named, the role OpsX signs in with, and buttons to copy the full policy or only the missing actions.
   **Lab shortcut (Stockholm, one account, billing on the same role):** the full policy is committed as
   [`deploy/aws/OpsX-EC2-Role-policy.json`](../../deploy/aws/OpsX-EC2-Role-policy.json) (role reads limited to
   `eu-north-1` + global reads + billing reads; a test fails if it drifts from the collectors). AWS console:
   IAM › Roles › `OpsX-EC2-Role` › Permissions › **Add permissions › Create inline policy** › JSON › paste the file ›
   Next › name `OpsX-ReadOnly` › Create. Then remove the older OpsX policy from the role so only one remains.
   The file is about 4 KB, within the 10,240-character limit for a role's inline policies.
3. In OpsX, on the account card: **Run Connection Doctor**. The "permission per service" list shows each collector.
   A missing one says exactly which action to add, or switch that collector off under **Scope**.
4. **Read now**. Within a minute the collector reads every service; refresh the page. **Coverage by service and
   Region** shows each read: Complete, Partial, No permission, Not enabled, Not available, Read failed, Not read yet.
5. **Resource Explorer** lists everything discovered; click a resource for its configuration, every relationship with
   the AWS call and field it was read from, and the changes OpsX observed.

6. **Architecture & Topology** draws the account by itself from what was read: VPCs, AZs, public / private subnets
   (decided from each route table), gateways, load balancers, instances with their volumes, databases, buckets.
   Click any box or line for its AWS evidence. **Security relationships** shows which groups allow which, and rules
   open to the internet. The line above the diagram says how old the oldest part is and which reads are missing.

7. **Changes & History**: every configuration change OpsX saw between two reads (before and after), and every
   CloudTrail write event (who called which API, on what, refused or not). A change is linked to the API call made on
   the same resource shortly before. Source IPs are shown to admins and SOC leads only. Events are kept 90 days.

Without the database (inside the container, read-only), all collectors at once:
```bash
sg docker -c "cli/opsxctl aws-check eu-north-1 <account-id>"
```

## Security & IAM

**Security & IAM** reads IAM (users, roles, groups, policies, MFA, masked access keys), Access Analyzer, Security
Hub, GuardDuty, Inspector, CloudTrail trails, AWS Config, KMS, WAF and S3 bucket settings, using the same generated
policy (copy it again after updating). A service that isn't turned on shows **Not enabled**: OpsX never enables
it. Indicators say which configuration they come from and what they don't prove. Effective access is never claimed.

## Cost & Budgets (billing connection)

1. In the billing account (for the lab, the same account), give the role the billing policy: **Cost & Budgets ›
   Billing connection › Read-only billing policy**. Cost Explorer must be enabled in the account (Billing console).
2. **Connect billing** (admin): name, billing account ID, instance role or a role to assume, request limit (20 a
   day by default; each Cost Explorer request, page and doctor probe counts, $0.01 each at AWS's price). A refresh
   makes 7 requests (daily by service, Region, account, charge type, usage type, forecast, anomalies).
3. **Run billing doctor**, then **Read now**. Amounts appear within a minute. AWS updates cost data at least once a
   day: today and yesterday are marked estimated.

## Scope

- **Regions:** "All Regions enabled in the account" (default for new accounts) reads every Region the account has
  enabled (`ec2:DescribeRegions`), minus the ones an admin unticks. "Only the Regions listed" reads just those. The
  Stockholm lab account was registered before A1 and keeps "Only the Regions listed" until an admin changes it.
- **Collectors:** an admin can switch any collector off; it stops reading and leaves the generated policy.
- After changing the scope, copy the policy again: its Region condition and actions follow the scope.

## What each state means

| State | Meaning | What to do |
|---|---|---|
| Complete | Read in full | — |
| Partial | Listing stopped at OpsX's page limit; nothing missing is marked deleted | Narrow the scope if it stays partial |
| No permission | AWS refused: what exists there is **unknown**, not empty | Add the named action, or switch the collector off |
| Not enabled | The AWS service isn't on (e.g. no Resource Explorer index) | Optional: the owner may turn it on. OpsX never does |
| Not available | Region not enabled, or service not offered there | — |
| Read failed | Network, throttling or an AWS error; older data stays with its age | Check outbound HTTPS from the OpsX server |

## When the network reads are missing

The diagram still draws what `ec2:DescribeInstances` and `ec2:DescribeVolumes` confirm: each instance with its
attached volumes, inside its VPC, Availability Zone and subnet. Boxes OpsX couldn't read are dashed and marked
**not read** (hover for the reason and the action to add). No CIDR, route, gateway or public / private tier is
shown for them. Lists and security counters say **Unknown** for what wasn't read, never 0.

## Limits

- Inventory is refreshed every 15 to 60 minutes per service (network and compute every 15). CloudTrail write events
  (every 5 minutes, delivered by AWS with a delay of minutes) make OpsX re-read the touched service sooner. Neither is
  real time; the scheduled read always catches what CloudTrail missed.
- Public IP addresses, VPN pre-shared keys, Lambda environment values and customer gateway addresses are never stored.
- Collector resources: 0.5 CPU, 384 MB, 3 tasks at once (`OPSX_AWS_CONCURRENCY`, 1 to 8).

## Customers, organization, Config history (M6)

- **Customer tag rules** (Global Accounts & Regions › Accounts & access): an admin picks an AWS tag key and value seen
  on discovered resources, chooses the OpsX customer, presses **Preview matches**, then **Approve rule**. Matching
  resources show under that customer (issues, Resource 360°, the customer's AWS tab). Remove a rule to undo; nothing
  changes in AWS.
- **What the account is (part 4):** Cloud › Accounts › Ownership › **Change** (admin). *Dedicated* = one customer owns
  the account; *shared* = it serves several customers; *internal* = the provider's own. Each resource's owner comes from
  an approved tag rule, then the OpsX server registered on that instance, then (dedicated accounts only) the account's
  customer; anything else shows as **unassigned**. Accounts that existed before part 4 start as shared: if one really is
  a single customer's, declare it dedicated. Recorded in the audit log; nothing changes in AWS.
- **Accounts in your AWS organization:** read from the management account only. Accounts not monitored are suggestions;
  register each with its own read-only role.
- **AWS Config history:** Resource 360° › Activity › **Load AWS Config history**. Works only where AWS Config records the
  resource; OpsX never turns Config on.
