# 2026-11-11 · AWS: trustworthy coverage, topology without the network reads

Owner feedback after reviewing the Stockholm lab (2 of 35 reads complete). Priorities 1 and 2 of the redesign
(`docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14).

## Cause found
- The lab role still has the Stage 4a policy (`docs/AWS_OPERATIONS_DESIGN.md`: `ec2:DescribeInstances`,
  `DescribeInstanceStatus`, `DescribeVolumes`, three CloudWatch reads). That allows exactly two collectors
  (instances, volumes). The generated policy (66 actions, 2,152 characters, inside IAM's size limits) hasn't been
  attached yet. This is an owner change in AWS; OpsX can't and mustn't change IAM. Not confirmed against the live
  role from the dev machine (no AWS access): the Doctor on the OpsX server confirms it.
- **Topology bug:** an instance was drawn only inside a VPC that OpsX had read. With the network reads refused, the
  instances were dropped, and their volumes fell into "regional services" labelled "Not attached" (wrong).

## What changed
- **Topology** (`server/src/aws/topology.ts`): `ec2:DescribeInstances` itself names each instance's VPC, subnet and
  Availability Zone. When the VPC or subnet read is missing, those boxes are still drawn from that evidence, dashed
  and marked **not read** with the reason and the action needed, with no CIDR, tier, route or gateway invented.
  Instances always carry their attached volumes (size, type, device). An instance is never dropped; an attached
  volume is never called "Not attached". A subnet whose route table wasn't read is **public or private unknown**
  (it used to say isolated).
- **Permissions to add** (Accounts & Regions): when AWS refuses reads, a card lists each refused read, the action
  AWS named, every action that read needs, the role OpsX signs in with, and the steps for an AWS administrator
  (copy the full policy, or only the missing actions; console path or CLI; then Doctor and Read now).
- **No misleading zero:**
  - Resource Explorer and Networking show which reads are missing above the list ("unknown, not empty").
  - Security & IAM: each headline says **Unknown** when none of its sources could be read, "at least" when some
    are missing, and "No finding service enabled" when that is the case. The Identities tab shows no empty user
    list when IAM wasn't read. Access keys say "not read" instead of "none".
- API: `GET /aws/inventory` returns `gaps`; `GET /aws/accounts/:id/coverage` returns `identity`;
  `GET /aws/security` returns coverage for every collector, with titles.

## Tests
- Unit: 5 new (the lab's exact case: only instances and volumes readable; builder and layout). Server 426 pass;
  web 14 pass; web build passes.
- Smoke test on its throwaway stack: 211 / 211 (one new check: the inventory names its unread parts).
- **Not tested: the real Stockholm account.** Discovery is not complete until the owner attaches the policy and
  the reads turn Complete there.

## Owner action (Stockholm)
1. `cd ~/OpsX && git pull && sg docker -c "cli/opsxctl start"`
2. AWS Operations › Accounts & Regions › **Permissions to add** › copy the policy › an AWS administrator replaces
   the policy on `OpsX-EC2-Role`.
3. Run Connection Doctor, then Read now. Expect every read Complete, Not enabled or Not available.
