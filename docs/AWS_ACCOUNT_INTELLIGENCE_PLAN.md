# AWS Operations: Account Intelligence plan (for review)

**Status:** approved 2026-11-10 (decisions in §13). Built: A1 (discovery, coverage, policy), A2 (architecture diagram), A3 (change detection), B1 (cost and budgets), B2 (security and IAM). Progress notes in
`docs/progress/2026-11-10-aws-*.md`.
Extends [AWS_OPERATIONS_DESIGN.md](AWS_OPERATIONS_DESIGN.md) (Stage 4a, built and validated on the Stockholm lab).
Confidence marks: **(verified)** = checked against AWS pages on 2026-11-10; **(check)** = from general knowledge,
confirmed against the AWS docs when that collector is built (the `anti-hallucination` step).

## 1. Goal

Open OpsX, connect an AWS account, and answer without the AWS Console: what exists, how it is configured and connected,
what the architecture looks like now, what it costs, whether a budget is close, which security controls exist, what is
exposed or unhealthy, what changed, which customers it touches, and which evidence proves each answer.

Still read-only, still evidence-driven (ADR-0003, ADR-0009). AWS stays one more evidence source on the same chain:
Connections → Discovery → Expectations → Observations → Results → Issues → Investigations → Reports.

## 2. What exists today and what is reused

| Today (Stage 4a) | Reused as | Change needed |
|---|---|---|
| `aws/client.ts`: default chain + AssumeRole with external ID, timeouts, `classify()` / `fixFor()` | The only way OpsX talks to AWS | Clients created on demand per service, not three fixed ones |
| `aws/doctor.ts`: credentials → identity → account → Region → permission | Doctor | Permission steps generated from the collector registry, grouped by category |
| `aws_accounts`, `aws_account_customers` (many-to-many) | Accounts and customer links | Add billing role, Region mode ("all enabled" or a list), category switches |
| `aws_resources` (upsert, `observed_at`, `gone_at` only after a complete listing) | **The** resource table | Drop the 2-type CHECK; add `arn`, `service`, `category`, `source`, `source_time`, `config_hash` |
| `aws_metrics` (14 days, bounded `GetMetricData`) | Monitoring | More metric sets per type, same bounds |
| `last_read` per Region and part | Coverage | Becomes its own table (`aws_coverage`), one row per account × Region × collector |
| `runAwsReads` in the worker (90 s budget) | Scheduling ideas | Moves to its own `aws-collector` process (§6) |
| Topology model (`assurance/topology-model.ts`: kinds, `RELATIONS` with flow/depends, impact) | Blast radius and links to Splunk hosts | AWS graph feeds it through explicit mappings |
| Workflow nodes `aws.cloudwatch`, `aws.instance_status`; servers from EC2 (`execution/servers.controller.ts`); `workflows/targets.ts` | Unchanged | They filter `type = 'ec2_instance'`, so keeping the type names keeps them working |
| Change Management targets (`aws_instance`) | Targets | Later: any `aws_resource`, plus before/after config as verification evidence |
| `AwsOperations.tsx` tabs (Overview, Accounts, EC2, Storage, Monitoring, Network placeholder, Changes placeholder) | Start of the new workspace (§9) | Regrouped into 10 areas |

Nothing is thrown away. Existing rows keep their type names (`ec2_instance`, `ebs_volume`).

## 3. Architecture

```text
            ┌──────────────── aws-collector (own container, same image) ───────────────┐
 accounts → │ scheduler → collector registry → bounded reads → normalize → upsert + diff │ → PostgreSQL
            │   ▲ CloudTrail poll (5 min) asks for targeted re-reads                     │
            └───┴────────────────────────────────────────────────────────────────────────┘
 PostgreSQL → API (aws.controller, topology, cost, security) → web workspace
            → assurance checks → issues / investigations / reports / change verification
```

### 3.1 Collector registry: new services without redesign

Same idea as the Workflow Studio node registry. One module per AWS service:

```ts
interface AwsCollector {
  id: string;                    // "ec2.vpc"
  service: string;               // "ec2"
  category: "compute" | "network" | "storage" | "database" | "identity" | "security" | "monitoring" | "cost";
  types: string[];               // resource types it owns, e.g. ["vpc"]
  scope: "regional" | "global";  // IAM, S3 listing, CE are global
  actions: string[];             // IAM actions it needs; feeds the policy generator and the doctor
  intervalMin: number;           // reconcile interval
  paidCalls?: string;            // set when a call costs money (Cost Explorer); the scheduler enforces a cap
  collect(ctx): Promise<{ rows: ResourceRow[]; links: LinkRow[]; complete: boolean }>;
  probe(ctx): Promise<void>;     // smallest read, used by the doctor
}
```

The engine does the rest for every collector: pagination limits, timeouts, rate limits per service, coverage rows,
upsert, `gone_at` only after a complete listing, config diff, links. A new service = one module + its actions.

### 3.2 Three discovery sources, layered

| Source | Role | Cost | Limits |
|---|---|---|---|
| **Service APIs** (Describe / List / Get metadata) | Primary, deep: full configuration and relationships for every modelled type | No charge for these reads **(check per service)** | Needs a collector per service |
| **AWS Resource Explorer** | Wide: lists resource types OpsX has no collector for yet, shown as "seen, not modelled" | No additional charge **(verified)** | Only if the account has an index. Cross-Region needs the optional aggregator index **(verified)**. Indexing can lag; first indexing up to 36 h **(verified, third-party source)** |
| **AWS Config** (advanced query, history) | Extra: relationships, and before/after history for changes OpsX did not see | Queries free; recording is billed per configuration item **(verified)** | Only if Config already records. **OpsX never enables Config** |

Workload Discovery on AWS (the reference) uses Config as its primary source plus SDK calls, and stores the graph in
Neptune and search in OpenSearch **(verified)**. OpsX takes the idea (Config + SDK, typed graph) but keeps PostgreSQL
(ADR-0002) and does not require Config, because many customer accounts don't record it.

### 3.3 Data model (migrations, Stage A unless noted)

| Table | Holds |
|---|---|
| `aws_resources` (extended) | + `arn`, `service`, `category`, `source` (`api` / `config` / `resource_explorer`), `source_time`, `config_hash`, `customer_id` (by approved rule only). Region `global` for global services |
| `aws_resource_links` | from, to, relation, **layer** (`configured` / `measured` / `inferred`), evidence (which field of which resource), `observed_at`, `gone_at` |
| `aws_resource_changes` | resource, time, kind (created / changed / deleted), previous and current config (diff), source (`opsx_diff`, `cloudtrail`, `config`), actor (CloudTrail only) |
| `aws_coverage` | account × Region × collector: state (`complete`, `partial`, `denied`, `not_enabled`, `not_supported`, `failed`, `never`), last attempt, last success, count, missing action |
| `aws_events` | CloudTrail write events kept (fields below), alarms, Health events (if the plan allows) |
| `aws_topology_layouts` | a person's saved positions per view. Never affects what is discovered |
| `aws_cost_daily`, `aws_cost_forecast`, `aws_budgets` (Stage B) | AWS's own numbers, with `read_at` and AWS's period |
| `aws_findings` (Stage B) | security findings from AWS services and OpsX's own configuration indicators, each with its source |

Raw configuration is stored with a size limit per resource. Known secret-bearing fields (for example user data,
environment variable values, connection strings) are never read or are dropped before storage.

## 4. Coverage model (every account)

The **Accounts & Regions** area shows a matrix: category × Region, each cell one state, with the missing action and
its fix. Rules:

- A permission error is `denied`, never "0 resources". A service that isn't turned on is `not_enabled`, never
  "no findings". Unknown stays Unknown.
- Each account says which Regions were checked, when discovery last fully succeeded, and whether its picture is
  **complete**, **partial** or **unknown**.
- Regions: "all enabled Regions" (read from the account) or an explicit list, approved by an admin.
- OpsX never turns on a chargeable AWS service. It says what turning it on would add.

## 5. Permissions

**Recommendation:** OpsX generates its own least-privilege policy from the collector registry (Accounts & Regions →
"IAM policy"), grouped in tiers the owner picks: Inventory, Network, Storage & databases, Identity, Security services,
Monitoring, Billing. No `*` actions, no data reads (no `s3:GetObject`, no `dynamodb:GetItem` / `Scan`, no
`secretsmanager:GetSecretValue`, no `ssm:GetParameter` with decryption, no `kms:Decrypt`, no `logs:GetLogEvents`).

Alternative (faster, broader): AWS managed `SecurityAudit` + `ViewOnlyAccess`. Mostly metadata, but wider than OpsX
needs. `ReadOnlyAccess` is **not** acceptable: it can read data (S3 objects).

Notes:
- Global services (IAM, Cost Explorer, Budgets, Organizations) can't use the `aws:RequestedRegion` condition from 4a in
  the same statement, so the generated policy splits regional and global statements **(check)**.
- **Billing is a separate connection** (`aws_billing`), usually in the payer / management account, with only billing
  actions. A standalone account is its own payer.
- Multi-account: one AssumeRole per account (already built). AWS Organizations can *suggest* member accounts;
  each one still needs registration and approval.

## 6. Collection, change detection and auto-updating topology

| Layer | How | Latency |
|---|---|---|
| 1. Reconcile | Every collector on its interval: network and compute 15 min, storage / database 30 min, IAM and security 6 h, cost 12 h | Up to the interval |
| 2. CloudTrail poll | `LookupEvents` every 5 min per Region, write events only. A write on a known resource type triggers a targeted re-read of that resource in the same cycle | CloudTrail delivery delay (average about 5 min **(check)**) + 5 min. 90 days of history, 2 requests/s per account per Region **(verified)** |
| 3. Optional push | Customer-installed EventBridge rule → SQS queue in their account, OpsX polls it | Seconds. Later stage, only with approval (receiving from SQS means deleting messages from a queue) |

Every re-read compares `config_hash`. A difference writes an `aws_resource_changes` row with before and after, and
the topology redraws from the database. Nobody edits the diagram. Pages show the last full reconcile and the last
event check, and never promise real time.

`aws-collector` runs in its own container (same image, like `workflow-runner`): its own budget, concurrency (Regions
in parallel, a rate limit per service), and a failed or slow AWS read never delays Splunk checks.

## 7. Architecture & Topology

**Built from `aws_resources` + `aws_resource_links` only.** Nothing drawn that wasn't read.

- **Layout:** AWS diagram convention: account → Region → VPC → Availability Zone columns → subnet rows (public /
  private, decided from the subnet's route table: a route to an internet gateway = public). Gateways on the VPC edge,
  load balancers spanning AZs, instances inside subnets with their volumes and network interfaces, databases in their
  subnet groups, security groups as an overlay. A deterministic layout written for this, on the React Flow 12 already
  in the app (nested groups). No new layout library unless this proves insufficient.
- **Views:** whole account · one Region · VPC / network · security relationships (security groups, who may reach whom)
  · dependencies (LB → target → instance → volume, Lambda → VPC → role) · blast radius (uses the existing
  `RELATIONS` flow / depends rules).
- **Interaction:** zoom, search, filter by type / tag / customer, expand or collapse groups, click a resource for its
  configuration, health, changes and evidence. A person may move things; positions are saved per view and discovery
  still updates the content.
- **Three layers, never mixed:**
  - **Configured** (solid): read from AWS configuration. A route or rule that *allows* a path.
  - **Measured** (strong colour): traffic seen in real evidence, VPC Flow Logs only. Off by default: it needs flow
    logs to exist and reading them costs money (CloudWatch Logs Insights charges per GB scanned **(check)**). Separate
    approval.
  - **Inferred** (dashed, labelled "suggestion"): for example "security group A allows 443 from B". Never shown as
    a working connection.
- **Icons:** AWS Architecture Icons (official set). AWS permits them for architecture diagrams; the terms are a
  click-through on the AWS icons page. Decision 1 below.
- **Links to the rest of OpsX:** a Splunk host or execution server is joined to its EC2 instance by an explicit,
  person-approved mapping (instance ID, private IP or tag rule). Discovery alone never makes something expected.

## 8. Cost, security and IAM (Stage B)

### 8.1 Cost & Budgets (billing connection)

| Shows | From | Notes |
|---|---|---|
| Month-to-date spend, daily and monthly trend, by service / account / Region / record type (credits, refunds) | `ce:GetCostAndUsage` | **$0.01 per request, each page counts (verified).** OpsX caps requests per day per billing account |
| Month-end forecast | `ce:GetCostForecast` | AWS's forecast, labelled as AWS's |
| Budgets, limit, spent %, remaining, threshold state | `budgets:ViewBudget` (DescribeBudgets) **(check)** | API price **(check)** |
| Unexpected increases | `ce:GetAnomalies` (if anomaly monitors exist) + OpsX's comparison of AWS daily numbers per service | OpsX's comparison is labelled as such, with the days compared. "Which service grew" comes from AWS numbers only |
| Idle / underused resources, savings | Cost Optimization Hub (no additional charge **(verified)**), Compute Optimizer **(check price)** | OpsX adds factual observations without a price: unattached volume, unassociated Elastic IP, stopped instance with volumes. **OpsX never invents a dollar estimate** |
| Free Tier usage | `freetier:GetFreeTierUsage` (read action **(verified)**) | Only where the account has Free Tier |
| Resource-level cost | Only if the account enabled resource-level data in Cost Explorer **(check)** | Otherwise "not available" |

Freshness: Cost Explorer updates at least once every 24 hours, and some data can arrive later **(verified)**. Every
cost number shows "AWS data as of …" and "read by OpsX at …". The newest days are marked unsettled.

### 8.2 Security & IAM

| Shows | From |
|---|---|
| Users, groups, roles, policies, attachments, trust policies, permission boundaries | `iam:GetAccountAuthorizationDetails` (one paginated read) **(check)** |
| MFA, password age, access-key age and last use (metadata only) | Credential report, `iam:ListAccessKeys`, `iam:GetAccessKeyLastUsed` **(check whether generating the report counts as a write)** |
| Account settings | `iam:GetAccountSummary`, `iam:GetAccountPasswordPolicy` |
| External and unused access | IAM Access Analyzer findings, if an analyzer exists |
| Findings | Security Hub, GuardDuty, Inspector, Config rule compliance: each only if enabled, each finding with its service and ID |
| Audit / logging posture | CloudTrail trails and status, KMS key metadata and rotation, WAF web ACL metadata |
| Network exposure indicators (OpsX, deterministic) | Security group rules open to `0.0.0.0/0` or `::/0` by port, NACLs, subnet route to an internet gateway, public IPs, public load balancers, S3 public access block and policy status, RDS "publicly accessible", unencrypted volumes and databases |

Honest wording:
- "Policy X attached to role Y allows `s3:*`" is a fact. **"Y can do Z" is not claimed**: effective access depends on
  SCPs, permission boundaries, resource policies, session policies and explicit denies. OpsX shows "effective access not
  evaluated" unless Access Analyzer (or a later, approved policy-simulator step) evaluated it.
- "Configured as reachable from the internet" needs security group **and** NACL **and** route **and** public address,
  and is still not "exploited" or "receiving traffic".
- Never read passwords, secret values, private keys, object contents, table items, parameter values or log contents.

## 9. Workspace (10 areas)

| Area | Primary question | Shape (not just tables) |
|---|---|---|
| Overview | Is this account OK, what does it cost, what needs attention? | Signal Deck cards: coverage, spend vs budget meter, open findings, recent changes, unhealthy resources |
| Resource Explorer | What exists? | Search + facets (type, Region, account, tag, customer), resource detail drawer |
| Architecture & Topology | What does it look like now? | Interactive canvas (§7) with view switcher and freshness line |
| Cost & Budgets | What does it cost, are we near a limit? | Trend chart, budget meters, by-service bars, forecast with AWS label |
| Security & IAM | What controls exist, what is exposed? | Exposure list with the exact config, identity graph, findings by source |
| Networking | How is the network built? | VPC cards → route and gateway map, security group explorer |
| Infrastructure | Compute, storage, databases and utilization | Grouped cards with status and charts (today's EC2 / EBS views move here) |
| Monitoring | What does CloudWatch say? | Alarms by state, metrics charts (today's Cloud Monitoring) |
| Changes & History | What changed, when, by whom? | Timeline with before / after diff, linked to topology and issues |
| Accounts & Regions | What can OpsX see? | Connections, doctor, coverage matrix, policy generator |

Built with the existing palette and `console/deck.tsx` / `ds.tsx` (Signal Deck), following `docs/UI_GUIDE.md` and the
`opsx-ui-page` skill. Every area keeps empty, loading, error, stale, partial and not-connected states.

## 10. Connections to the rest of OpsX

- **Issues:** new check kinds (instance status, alarm in ALARM, budget threshold crossed, high/critical finding,
  collector failing = "AWS evidence unavailable", never "resource down"). Same issue engine and recovery rule.
- **Investigations:** AWS changes and events near an issue's start appear as "change near this time", with both times.
  Never "the cause" without evidence.
- **Change Management:** targets can be any AWS resource; verification can show the before / after configuration.
- **Reports:** monthly cost and budget section, findings summary, coverage.
- **Customers:** account ↔ customer (exists) plus resource ↔ customer by a tag rule an admin approves. Shared resources
  stay shared.
- **Workflow Studio:** read-only nodes later ("AWS resources", "AWS changes").

## 11. Cost of running it (per account)

| Read | Price | OpsX default |
|---|---|---|
| EC2 / VPC / IAM / ELB / RDS / Lambda / ECS / EKS / S3 metadata Describe and List | No charge **(check per service)** | Intervals in §6 |
| Resource Explorer | No additional charge **(verified)** | Only if an index exists |
| Config advanced query | Free if Config records **(verified)** | Only if Config records |
| CloudTrail `LookupEvents` | No charge for event history **(check)**, 2 req/s limit **(verified)** | 5 min |
| CloudWatch `GetMetricData` | Charged per metric requested **(check rate)** | Bounded, as in 4a |
| Cost Explorer | $0.01 per request and per page **(verified)** | 2 refreshes a day, hard cap 20 requests a day (at most about $6 a month per billing account) |
| Security Hub / GuardDuty / Inspector finding reads | Reading is free **(check)**; the services themselves are paid | Read only if enabled |
| VPC Flow Logs (measured layer) | Logs Insights per GB scanned **(check)** | Off |
| Reachability / Network Access Analyzer | Paid per analysis **(check)** | Not used |

## 12. Stages

Status 2026-11-12: A1–B2 and M1–M6 built; **C** built (ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront,
API Gateway; KMS and WAF in B2; Config history on demand in M6); **D** built: Overview (M1), AWS checks → issues,
Change Management targets, reports, blast radius (M1), customer tag rules, Workflow nodes, Organizations suggestions
(M6). Open only behind an approval: EventBridge → SQS (creates AWS resources) and per-resource cost (paid AWS
setting). Nothing validated on the Stockholm account yet ([C/D note](progress/2026-11-11-aws-stage-c-d.md),
[M6 note](progress/2026-11-12-aws-m6-tags-org-config-workflow.md)).

| Stage | Builds | Done when (validated on the Stockholm lab) |
|---|---|---|
| **A1** Discovery framework + coverage | `aws-collector` container, registry, migrations, collectors: EC2 (instances, volumes, ENIs, EIPs, AMIs owned, snapshots owned), VPC (VPCs, subnets, route tables, IGW, NAT, endpoints, peering, TGW attachments, VPN), security groups, NACLs, ELBv2 (LBs, target groups, health), Auto Scaling, RDS, Lambda, S3 (bucket metadata), Resource Explorer long tail; policy generator; doctor by category; Accounts & Regions coverage; Resource Explorer page | Counts match the console, a denied permission shows `denied` |
| **A2** Topology | Network / Region / account views, AWS icons, inspector, saved layouts, configured + inferred layers | Diagram matches the lab VPC |
| **A3** Change detection | Config diff, CloudTrail poll + targeted re-reads, Changes & History page, topology freshness | A security group edit by the owner appears with before / after |
| **B1** Cost & Budgets | Billing connection, Cost Explorer, forecast, budgets, anomalies, optimization hub, Free Tier | Numbers match Billing console, freshness shown |
| **B2** Security & IAM | IAM inventory, credential metadata, Access Analyzer, security services, exposure indicators | Each finding cites its configuration |
| **C** More services + analysis | ECS, EKS, DynamoDB, EFS, Backup, Route 53, CloudFront, API Gateway, WAF, KMS; Config history; security-relationship and dependency views; investigation links | Per service |
| **D** Full experience | Overview, assurance checks → issues, customer tag rules, reports, Change Management targets, Workflow nodes, blast radius, Organizations suggestions, optional EventBridge → SQS | End-to-end test with a Splunk issue and an AWS change |

Each stage: short design check, build, one smoke test, lab validation, short review, push only on "push it".
Tests that change a lab resource (for example the security group edit in A3) are done by the owner, each approved.

## 13. Decisions (approved 2026-11-10)

Owner's answers: 1 official AWS Architecture Icons, following AWS's terms (used for architecture diagrams, unmodified,
only the icons needed); 2 generated least-privilege policy, showing exactly which permissions each collector needs;
3 separate `aws-collector` container with resource, concurrency and API limits; 4 all enabled Regions by default, admin
can narrow, never enable a Region, validate on Stockholm first; 5 Cost Explorer hard limit 20 requests a day (pages
counted), cached, freshness shown, configurable; 6 CloudTrail events kept 90 days with actor, action, resource, time,
outcome and source IP (restricted access), user agent excluded; 7 VPC Flow Logs deferred, measured layer designed in.

Original questions:

1. **Icons:** use the official AWS Architecture Icons (the owner downloads the set and accepts AWS's terms; OpsX
   bundles only the SVGs it uses)? Recommended. Otherwise OpsX draws its own neutral icons.
2. **Permissions:** OpsX-generated least-privilege policy (recommended) or AWS managed `SecurityAudit` +
   `ViewOnlyAccess`?
3. **Collector process:** separate `aws-collector` container (recommended) or keep it inside the worker?
4. **Regions:** "all enabled Regions" by default, with an admin able to narrow it (recommended), or an explicit list
   only? (4a allows at most 10.)
5. **Billing:** on the lab, billing is the same account (standalone). Is the Cost Explorer cap of 20 requests a day
   (about $6 a month at most) acceptable?
6. **CloudTrail personal data:** keep the actor identity (user / role ARN) for 90 days and drop source IP and user
   agent? (Open decision 6 from the 4a design.)
7. **Measured traffic (VPC Flow Logs):** leave out until a separate approval (recommended)?

## 14. Redesign direction (owner feedback, 2026-11-11)

Acceptance test: *can I open OpsX and understand my AWS account (infrastructure, architecture, cost, security, health,
changes) without the AWS Console for normal visibility and investigation?* Collection alone doesn't meet it.

| Priority | What | Status |
|---|---|---|
| 1 | Missing IAM permissions reported exactly; denied never shown as zero; coverage trustworthy | Built 2026-11-11; Stockholm re-check waits for the owner to attach the policy |
| 2 | EC2 and volumes always drawn in the account → Region → VPC → AZ → subnet chain, unread network marked | Built 2026-11-11 |
| 3 | Seven workspaces and Resource 360° (one canonical detail per resource), duplicates removed | Built 2026-11-11 (M1), with CloudWatch alarms, Overview, blast radius and OpsX connection links |
| 4 | Cost: reconciliation of every figure (definition, scope, dates, source), usage, credits, explanations | Built 2026-11-11 (M2); per-resource cost needs an AWS setting (not read) |
| 5 | Security & IAM: full visibility once readable; security changes and their resource impact | Built 2026-11-11 (M3); full picture needs the policy attached |
| 6 | Global Regions map; digital twin uses (blast radius, history compare, AWS ↔ Splunk correlation) | Built 2026-11-11: map + AWS Health (M4), blast radius (M1), issues ↔ AWS evidence, what's different since, diagram history (M5) |

**Seven workspaces (proposed mapping; every existing function is kept):**

| New workspace | Takes over |
|---|---|
| Overview | Overview, plus account-wide coverage, cost, security and change headlines |
| Resources & Infrastructure | Resource Explorer, Infrastructure, Monitoring, Networking (as a category) |
| Architecture & Topology | Architecture, network detail and security-relationship views; later dependency and history views |
| Security & IAM | Security & IAM, plus security configuration changes |
| Cost & Optimization | Cost & Budgets, plus reconciliation, usage and optimization |
| Activity & Investigations | Changes & History, plus investigation timelines |
| Global Accounts & Regions | Accounts & Regions (coverage, permissions, scope), plus the Region map |

**Resource 360° (proposed):** one page per resource (`/aws/resources/:id`) fed by one API: identity and configuration,
health, metrics where measurable, network placement, storage, IAM and security configuration, AWS-reported cost where
AWS provides it, changes and activity, the OpsX customer and Splunk service, related issues and dependencies. Other
pages show a short summary and link to it. Limits stay visible: memory and disk aren't in CloudWatch without an
agent; resource-level cost exists only where AWS reports it; OpsX never invents either.
