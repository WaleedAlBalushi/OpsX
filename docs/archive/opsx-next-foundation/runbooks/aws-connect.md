# Connect an AWS account (read-only discovery)

OpsX Next reads AWS as two identities:

1. **Base identity**: who the discovery worker is. On this host: your IAM Identity Center (SSO) session, read
   read-only from `~/.aws` by the `worker-discovery` container only. On EC2 later: an instance role.
2. **`OpsX-ReadOnly`**: a role in the customer account that trusts only that base identity, with an external ID unique
   to the connection. It has the generated read-only policy (Describe/List/Get metadata; no data reads, no writes).

OpsX never creates, changes or deletes the role. Your AWS administrator deploys it.

## 1. Give the discovery worker a base identity (once per host)

```bash
# AWS CLI v2 in WSL (official installer)
curl -sSLo /tmp/awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip
cd /tmp && unzip -q awscliv2.zip && sudo ./aws/install && aws --version

aws configure sso                       # profile name: opsx-lab; your SSO start URL; account 251783195338
aws sso login --profile opsx-lab
aws sts get-caller-identity --profile opsx-lab
```

The permission set you pick only needs `sts:AssumeRole` on `arn:aws:iam::*:role/OpsX-ReadOnly` (and, from Phase 3,
on `arn:aws:iam::*:role/OpsX-Operator-*` for approved changes; see [aws-operations.md](aws-operations.md)). A
dedicated minimal permission set ("OpsXDiscovery") is better than reusing an administrator one.

Then in `deploy/.env`:

```bash
OPSX_AWS_DIR=/home/stone/.aws
OPSX_AWS_PROFILE=opsx-lab
```

and `cli/opsxctl start` (recreates `worker-discovery` with the mount).

## 2. Register and connect the account in OpsX

1. **Customers & Integrations → Add environment**: kind *AWS account*, reference `251783195338`, class *Lab*.
2. **AWS connections → Connect AWS**: home Region `eu-north-1`, *Listed Regions*. OpsX generates the role ARN and an
   external ID.
3. **Run doctor**: "Base identity" should pass; "Assume role" fails until the role exists. That's expected.
4. **Setup tab**: download `opsx-readonly-role.json` (CloudFormation). It names your base identity and this
   connection's external ID.

## 3. Deploy the role (AWS administrator, in the lab account)

CloudFormation → Create stack → *Upload a template file* → `opsx-readonly-role.json` → acknowledge IAM resources →
Create. Or create the role by hand from the trust policy and permissions policy on the Setup tab.

## 4. Verify and start discovery

**Run doctor** again: all steps OK (or gaps named precisely). When it passes, discovery starts by itself:

| Where | What you see |
|---|---|
| Coverage | every collector × Region: Read · count, Denied (with the missing action), Not enabled, Not read yet |
| Regions | active / quiet / empty / unknown, and how often each is read |
| API usage | every AWS call OpsX made, per day and operation, with its list price |

Compare the counts with the AWS console (EC2 → Instances, Volumes, Security groups; VPC → Your VPCs, Subnets).

## Notes

- **SSO sessions expire.** When they do, the doctor's first step fails with "no usable base AWS identity" and
  discovery pauses (nothing is marked gone or healthy). Run `aws sso login --profile opsx-lab`, then Refresh.
- **Budgets:** each connection has a daily call cap (default 50,000) and cost cap (default $1.00 est.). When reached,
  collection pauses until 00:00 UTC and coverage says so.
- **Health events** need a Business support plan or higher; without it the collector shows *Not enabled* and is
  re-tried weekly, not every 15 minutes.
- Changing the permission set used for SSO changes the base identity: regenerate and redeploy the trust policy.
- **When OpsX adds collectors, the generated policy grows.** Redeploy the template from the Setup tab (update the
  stack); until then the new reads show as *Denied* with the exact missing action, never as zero.
- **CloudTrail:** write events are polled every 5 min (active Regions) to 30 min (empty ones) and kept 90 days with the
  actor's ARN and source IP; user agents and request parameters are never stored.
