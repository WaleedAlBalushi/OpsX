# 2026-11-11 · AWS Stage C and D: more services, AWS issues, change targets, report, Splunk host readings

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §10 and §12 (stages C and D). Completes the remaining buildable items
after M1–M5.

## What changed
- **Eight more AWS services** (`aws/collectors/apps.ts`, registered in `collectors/index.ts`): ECS clusters and
  services, EKS clusters, DynamoDB tables, EFS file systems, AWS Backup vaults and plans, Route 53 hosted zones,
  CloudFront distributions, API Gateway (REST, HTTP, WebSocket). Metadata only: no items, files, DNS records or API
  definitions. Links only from fields AWS returns (ECS service → cluster / subnets / security groups / target group,
  EKS → VPC / subnets / security groups, EFS mount target → subnet); a CloudFront origin naming an S3 bucket is an
  **inferred** link. The generated IAM policy, doctor and coverage pick up the new read actions automatically
  (`apigateway:GET` is API Gateway's only read action; the registry test allows exactly that one exception).
  SDK clients pinned at 3.1156.0 (released 2026-10-22).
- **AWS conditions → OpsX issues** (`aws/aws-checks.ts`, worker job `aws-checks`, every 5 min): EC2 status check
  impaired (Broken), CloudWatch alarm in ALARM (Degraded), active HIGH / CRITICAL security finding (Degraded / Broken),
  budget actual ≥ limit (Degraded), account unreadable (Unknown, "AWS evidence unavailable", never "resource down").
  Same issue engine and verified-recovery rule (`runner.trackIssue`, now exported, with `investigate: false`: no
  Splunk playbook). Customer = the account's only customer, otherwise shared. No reading = no verdict. Issues page
  shows them under "AWS Operations".
- **Change Management targets:** any discovered AWS resource (`aws_resource`, migration `202612031000`); the change
  links to its Resource 360° page.
- **Reports › AWS accounts** (`GET /api/reports/aws?days=7|30|90`): per account coverage first (with missing
  permissions), inventory by type, active findings by severity, configuration changes, AWS issues; monthly cost by
  record type with AWS's "estimated" flag; budgets reached. CSV.
- **Memory and disk in Resource 360°** for an instance that is a Splunk server: Splunk's own host readings
  (introspection), labelled **Splunk-reported**, shown only when the host is unambiguous (Splunk reports one host, or
  one host's name is the instance's name or default EC2 hostname).
- Fix (M1 page): long missing-permission names on the AWS Overview widened the page; they wrap now.

## Tests
- Unit: 14 new (collectors with a fake AWS client, AWS issue rules, Splunk host matching). Server 463, web 14.
  Smoke 218 / 218.
- Throwaway stack with test rows: 4 AWS issues opened with the account's customer (status impaired, alarm, critical
  finding, Region denied); after the status check recovered the issue counted 1 of 3 healthy checks and stayed open;
  the AWS report, change target list and Resource 360° memory / disk card rendered; 12 routes at 1440 and 390 px
  without console errors or sideways scroll.
- **Not tested on the real account** (no AWS access from the dev machine).

## Still open
- Real-account validation (OpsX server, Splunk-01, Splunk-02) after the generated policy is attached.
- AWS Config history, cost per resource (needs a paid AWS setting), customer tag rules, Workflow Studio AWS nodes,
  Organizations suggestions, EventBridge → SQS (optional).
