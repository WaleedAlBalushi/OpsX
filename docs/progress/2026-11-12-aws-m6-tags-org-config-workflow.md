# 2026-11-12 · AWS M6: customer tag rules, Organizations suggestions, Config history, Workflow nodes

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` Stage C (Config history) and D (customer tag rules, Workflow nodes,
Organizations suggestions).

## What changed
- **Customer tag rules** (Global Accounts & Regions › Accounts & access): "AWS tag key = value → OpsX customer",
  for one account or all. An admin previews what a rule matches, then approves it (audited). Only a resource's own
  tags count; two customers for one resource is a conflict and stays shared. Used by:
  - AWS issues: a status-check issue, or an alarm on a tagged instance, belongs to that customer (account customer
    otherwise);
  - Resource 360°: the customer and how it was decided (tag rule, account, conflict, shared);
  - the customer page (AWS tab): accounts assigned to the customer and resources by tag rule.
  Migration `202612041000_aws_customer_tag_rules`; API `GET/POST /aws/tag-rules`, `POST /aws/tag-rules/preview`,
  `DELETE /aws/tag-rules/:id`, `GET /aws/tags`, `GET /aws/customers/:id/resources`.
- **AWS Organizations suggestions:** new read `organizations.accounts` (`organizations:DescribeOrganization`,
  `organizations:ListAccounts`, every 6 h). Lists member accounts (ID, name, state, management or not; no e-mail) and
  whether OpsX monitors each. Suggestions only: an admin registers an account with its own read-only role. From a
  member account (only the management account may list) or outside an organization it says **Not enabled** with the
  reason.
- **AWS Config history** in Resource 360° › Activity, loaded on request: AWS Config's own configuration items for the
  resource and which fields changed between them (`config:GetResourceConfigHistory`, cached 10 min). When Config
  doesn't record the resource or the Region: "Not enabled", never an empty history. Not offered for IAM (Config uses
  role IDs OpsX doesn't hold).
- **Workflow Studio nodes** (read-only, from OpsX's inventory, no AWS call): **AWS resources** (filter by type,
  Region, tag, name) and **AWS changes** (configuration changes and CloudTrail events in a window, for one resource or
  the target instance).

## Policy
Three actions added to the generated policy: `config:GetResourceConfigHistory`, `organizations:DescribeOrganization`,
`organizations:ListAccounts`. Copy the policy again after pulling.

## Dependencies
`@aws-sdk/client-organizations` 3.1156.0 (same version as the other clients; nothing else moved). Audit: 0.

## Tests
- Unit: 8 (tag matching, account scope, conflicts, issue customer through an alarm, Config diffs, Config not
  recording, unsupported type makes no call, Organizations without e-mail, member account → Not enabled). Server 471.
- Throwaway stack with test rows: preview matched the tagged instance, the rule was approved, the customer page API
  listed it, and the AWS status-check issue opened under the rule's customer although the account has none.
- **Not tested on the real account.**

## Not built (needs approval)
- EventBridge → SQS change feed: it creates resources in the AWS account (a rule and a queue), which the plan keeps
  behind a separate approval. The 5-minute CloudTrail read already covers changes.
- Cost per resource: needs Cost Explorer's paid resource-level setting.
