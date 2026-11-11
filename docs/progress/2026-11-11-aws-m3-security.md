# 2026-11-11 · AWS M3: security changes with impact, network access

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14, priority 5. Builds on B2 (identities, findings, exposure, logging).

## What changed
- **Security changes** (Security & IAM tab, last 30 days): every change to a security control — security groups,
  NACLs, route tables, internet gateways, IAM users / roles / groups / policies, KMS keys, S3 bucket settings,
  CloudTrail trails, AWS Config, WAF — from two AWS sources kept apart:
  - a configuration difference OpsX saw between two reads (security group rules shown as "rule added / removed", a rule
    newly open to the internet flagged "Weakens a control");
  - a CloudTrail write event matching security APIs (Authorize/Revoke security group rules, attach/put policies,
    access keys, MFA, StopLogging, DeleteTrail, key disable/deletion, bucket policy and public access block…).
  Each change lists what it affects (OpsX analysis over AWS relationships: group members, instances in a NACL's or
  route table's subnets, instances running with a role, principals with a policy, volumes encrypted with a key) and the
  OpsX services behind them (the Splunk / server connection whose host is an affected instance, and its customer).
- **Network access** tab: every security group with its inbound rules (open to anywhere highlighted) and what uses it;
  unused groups marked. Without `ec2:DescribeSecurityGroups` it says unknown, not empty.
- API `GET /aws/security` returns `changes` and `networkAccess`; coverage now includes the CloudTrail read.
- Module `server/src/aws/security-changes.ts` (`ruleDelta`, `affectedBy`, `securityChanges`, `networkAccess`).

## From AWS / from OpsX
Rules, members, identities, events and findings are AWS's. Impact, risk flags and OpsX service links are OpsX analysis,
labelled. Effective access is still not computed (SCPs, boundaries, session and resource policies).

## Tests
- Unit: 4 (rule delta and the internet flag, affected resources per control, impact to the OpsX connection, network
  access order). Server 444, web 14.
- Throwaway stack with test rows: Network access and Security changes rendered (open rule flagged, impact reached the
  instance and its Splunk connection).
- **Not tested on the real account.**

## Not done
IAM policy simulation (`iam:SimulatePrincipalPolicy`), SCPs (Organizations), Macie / Detective, findings → OpsX issues.
