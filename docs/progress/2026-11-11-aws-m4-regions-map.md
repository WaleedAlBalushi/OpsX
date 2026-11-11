# 2026-11-11 · AWS M4: Global Accounts & Regions map, AWS Health events

Plan: `docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md` §14, priority 6 (map part).

## What changed
- **Regions map** (Global Accounts & Regions › Regions map, API `GET /aws/regions`): an interactive world map of AWS
  Regions (SVG; Natural Earth land outline from the `world-atlas` package, ISC; Region points at their city or country
  from OpsX's reference list `awsRegions.ts`, approximate). Keyboard and table access included.
  For every Region three facts stay separate:
  - **enabled for the account** — `ec2:DescribeRegions` (unknown until read);
  - **monitored by OpsX** — the account's Region scope;
  - **affected by an AWS service event** — the AWS Health API.
  Selecting a Region shows, per account: resources read (by type), instance health, alarms in ALARM, OpsX exposure
  (high) and AWS findings, read coverage (complete / refused / not read yet), changes in 7 days, cost this month by
  Region (Cost Explorer), and a link to its architecture diagram.
- **New AWS read: AWS Health events** (`health.events`, `health:DescribeEvents`, global, every 15 min, last 14 days):
  service, event type, status, scope (AWS service event in the Region vs about this account's resources). AWS only
  allows the Health API with a Business, Enterprise On-Ramp or Enterprise support plan; otherwise AWS answers
  SubscriptionRequiredException and OpsX shows **Not enabled**, never "no events". Adds one action to the generated
  policy.
- Accounts, Doctor, coverage, permissions and scope are under **Accounts & access**; links that point at permissions
  open that view.

## Dependencies added (pinned)
`@aws-sdk/client-health` 3.1156.0 (server, same version as the other AWS clients); `world-atlas` 2.0.2 and
`topojson-client` 3.1.0 (web), `@types/topojson-client` 3.1.5 (dev). `npm audit --omit=dev`: 0 vulnerabilities.

## Tests
- Unit: 2 (Health not enabled → Not enabled; events stored by Region and scope). Server 446, web 14.
- Throwaway stack with test rows: map page, Region panel and table rendered; enabled / monitored / event shown apart.
- **Not tested on the real account.** The Stockholm account likely has the Basic support plan, so AWS Health will show
  "Not enabled" there.
