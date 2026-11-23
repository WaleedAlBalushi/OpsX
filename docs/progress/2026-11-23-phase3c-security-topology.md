# 2026-11-23 · Phase 3c: Security & IAM, Architecture & Topology

Status: **built and checked on a throwaway stack** (labelled fixtures, no AWS). Phase 3 code is complete; what's left
is the live demo on the lab account.

## Built

| Area | Delivered |
|---|---|
| Collectors (ported unchanged from OpsX v2 `collectors/security.ts`) | IAM users, groups, roles, policies, credentials report and account settings; Access Analyzer, Security Hub, GuardDuty and Inspector findings; CloudTrail trails; Config recorders; KMS keys; WAF web ACLs; S3 bucket security settings. Resource Explorer's skip list gained the IAM, KMS and trail types so nothing shows twice |
| Rules (ported unchanged: `exposure.ts`, `topology.ts`, with their tests) | Exposure indicators that cite the API call and field they come from and say what they don't prove; the topology account → Region → VPC → AZ → subnet → resources, with stubs ("details not read") for what discovery names but couldn't read |
| API | `GET /aws/security` (exposure, AWS findings by severity, identities, posture, coverage of each security read) and `GET /aws/topology` (diagram, connections with evidence, every missing read in words), both per connection, RLS-scoped (another customer's connection → 404) |
| Pages | **Security & IAM** (KPIs that show "not read" instead of 0, tabs Exposure / AWS findings / Identities / Posture / Coverage); **Architecture & Topology** (nested diagram, links to each resource, connections read from AWS with their evidence) |
| Also | Command Center: "approvals waiting for you" and current wording; Activity: operation events link to the operation's page (steps and its AWS calls) |

## Verified

Unit 119/119 (21 ported), integration 67/67 (new: exposure and topology only from what was read, other customer
404), smoke 32/32, browser at desktop and phone width (no overflow). Fixed during the check: the CloudTrail-trails KPI
showed 0 when trails had never been read; each KPI now depends on its own read.

## Needs the owner

The generated read-only policy grew with the security reads (IAM, Access Analyzer, Security Hub, GuardDuty, Inspector,
CloudTrail, Config, KMS, WAF, S3). If the role was deployed before, redeploy it from the connection's Setup tab; until
then these reads show *Denied* with the exact action, and the pages say "not read".
