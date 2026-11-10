# 2026-11-10 · AWS Account Intelligence A1: discovery, coverage, policy

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` (approved 2026-11-10 with the owner's seven decisions). Setup:
`docs/runbooks/aws-account-intelligence.md`.

## What changed
- **Collector registry** `server/src/aws/collectors/` (`types.ts`, `ec2.ts`, `network.ts`, `services.ts`, `index.ts`):
  23 collectors, each with its read-only IAM actions, interval, scope and a doctor probe. Network: VPCs, subnets,
  route tables (routes and associations), internet / egress-only gateways, NAT gateways, VPC endpoints, peering,
  transit gateways and attachments, Site-to-Site VPN, security groups (rules), network ACLs, network interfaces,
  Elastic IPs, load balancers (listeners, target groups, target health). Compute: EC2 instances, Auto Scaling, Lambda,
  owned AMIs. Storage: EBS volumes, owned snapshots, S3 buckets (metadata). Databases: RDS and Aurora. Long tail:
  AWS Resource Explorer (types OpsX doesn't model yet, "seen, not modelled").
- **Engine** `server/src/aws/discovery.ts`: bulk upsert, typed links with evidence (call + field), configuration
  hash and diff (created / changed / deleted with before and after; the first read is a silent baseline), a resource
  is marked gone only after a complete listing, coverage per account × Region × collector.
- **aws-collector container** (`server/src/aws-collector.ts`, `aws/scheduler.ts`, compose service): its own process,
  0.5 CPU / 384 MB, 3 tasks at once, heartbeat, 10-minute cycle budget, refresh requests, daily retention (changes 180
  days, deleted resources 30 days, metrics 14 days). The worker's AWS job is removed.
- **Regions:** all enabled Regions by default (`ec2:DescribeRegions`, every 6 h, never enables one), admin can exclude;
  or a fixed list.
- **IAM policy generator** `aws/policy.ts`: exactly the actions of the collectors switched on; regional statement
  limited by `aws:RequestedRegion`; tests forbid data/secret actions and wildcards.
- **Doctor:** one permission probe per collector ("Coverage · …"), DryRun where AWS supports it.
- **API:** `GET /aws/collectors`, `GET /aws/accounts/:id/coverage`, `GET /aws/accounts/:id/policy`,
  `PATCH /aws/accounts/:id/scope`, `GET /aws/inventory`, `GET /aws/inventory/:id`; `POST …/refresh` now queues.
- **Migration** `202611281000_aws_discovery.sql`: open resource types, `aws_resource_links`, `aws_resource_changes`,
  `aws_coverage`, `aws_refresh_requests`, `aws_collector_state`, Region scope and collector switches.
- **Web:** AWS Operations has the 10 approved areas. New: Resource Explorer (search, filters, detail drawer with
  relationships, evidence, configuration and changes), Networking (network inventory; diagram in A2), Infrastructure
  (EC2, EBS, all compute / storage / databases), Accounts & Regions coverage matrix, policy and scope editor.
  Topology, Cost, Security and Changes show what each stage will add.
- **CLI:** `opsxctl aws-check` also runs every collector read-only and prints what it would discover.

## Never stored
VPN customer gateway configuration (contains pre-shared keys), customer gateway addresses, public IP addresses,
Lambda environment values (names only), endpoint policy documents (B2 reads policies deliberately).

## Tests
- Unit: 18 new (registry read-only actions, policy, hash / diff, denial → "No permission", scheduler, pool limit,
  Region scope, collectors with a fake AWS: links and evidence, no secrets, status vs configuration). Server 394 pass.
- Throwaway PostgreSQL: migrations; two fixture runs → baseline, then changed / created / deleted with before and
  after; denied read keeps data and names the action; partial listing marks nothing gone; inventory hides Resource
  Explorer duplicates; collector heartbeat and clean shutdown.
- Not tested here: real AWS (no AWS access from the dev machine). Validation on the Stockholm lab follows the runbook.

## Unsupported (later stages)
Topology diagram (A2), CloudTrail change detection (A3), cost (B1), IAM and security services (B2), ECS / EKS /
DynamoDB / EFS / Route 53 / CloudFront / API Gateway / WAF / KMS collectors (C, appear meanwhile as "Other" through
Resource Explorer if the account has an index), Classic Load Balancers, AWS Config as a source.
