# 2026-11-10 · AWS Account Intelligence B2: Security & IAM

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §8.2.

## What changed
- **11 collectors** (`server/src/aws/collectors/security.ts`), all Describe / List / Get and switchable:
  - IAM users, groups, roles (trust policy, last used) and customer managed policies with their documents
    (`iam:GetAccountAuthorizationDetails`).
  - IAM sign-in, MFA and access-key metadata (`ListUsers`, `GetLoginProfile`, `ListMFADevices`, `ListAccessKeys`,
    `GetAccessKeyLastUsed`): key IDs masked, never a secret. The credential report isn't used because it needs a
    "Generate" call.
  - Account summary and password policy.
  - IAM Access Analyzer, Security Hub (active, medium and above), GuardDuty (not archived) and Inspector (active,
    high / critical) findings.
  - CloudTrail trails and status, AWS Config recorder and rule compliance, KMS keys (metadata, rotation), WAF web
    ACLs, S3 bucket access settings (public access block, policy status, default encryption; no object listed).
  - A service that isn't on (no detector, not subscribed, no analyzer, Config not recording) is **Not enabled**,
    never "no findings". OpsX never enables any of them.
- **Exposure and hygiene indicators** (`server/src/aws/exposure.ts`, pure). Each cites its AWS call and field, and
  says what it doesn't prove:
  - Security groups open to the internet (high for admin / database ports).
  - Instances configured as reachable from the internet. That needs all four: a public address, a subnet routed to
    an internet gateway, a NACL that allows the traffic (first matching inbound rule) and an open security-group rule.
  - Publicly accessible databases; buckets public by policy or without a full public access block.
  - Unencrypted volumes and databases.
  - Identity: root without MFA, root access keys, no password policy, console users without MFA, old or unused
    access keys, any-principal trust policies.
  - AdministratorAccess attachments are listed as attachments only (info). **Effective access is never claimed**:
    SCPs, permission boundaries, resource and session policies and explicit denies aren't evaluated.
  - No multi-Region trail logging; customer keys without rotation.
- **API** `GET /aws/security?accountId`: indicators, findings, identities (users joined with their sign-in data,
  roles, groups, policies), logging and encryption, coverage of each source.
- **Web** `pages/AwsSecurity.tsx`:
  - A sources line shows what was readable (Complete / Not enabled / No permission / Not read yet).
  - Tiles: exposure, findings, identities, audit logging.
  - Four tabs: Exposure (evidence and limits per item), AWS findings (filterable table), Identities & policies
    (users, roles, groups, policies, with the "effective access not computed" note), Logging & encryption.
  - Every item opens the resource drawer (configuration, policy documents, relationships, changes).
- Resource Explorer lists identity and security types (categories Identity and Security).

## Owner action
The generated IAM policy now includes the identity and security reads. Copy it again from Accounts & Regions (or
switch those collectors off). IAM reads need `iam:GetAccountAuthorizationDetails`, which returns policy documents
(configuration, not secrets).

## Tests
- Unit: 7 new (NACL first-match, the four-condition reachability rule and its evidence order, no effective-access
  claim, root / console MFA / public bucket / no trail, trust principals, masked access keys and no
  Generate / Create / Update / Delete / Secret calls, Security Hub not subscribed → Not enabled). Server 422 pass.
- Throwaway stack with fixture security rows (test data only): Exposure, Identities tabs and sources line checked.
  Smoke test 210 / 210.
- Not tested here: the real Stockholm account.

## Unsupported (later)
IAM policy simulation (`iam:SimulatePrincipalPolicy`), SCPs (Organizations), account-level S3 public access block,
CloudFront-scope WAF, Macie, Detective, security findings as OpsX issues (stage D).
