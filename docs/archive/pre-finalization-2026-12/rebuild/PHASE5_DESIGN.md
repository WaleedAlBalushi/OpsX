# Phase 5: Cloud Financial Intelligence: review and design

Written 30 Nov 2026 by the incoming developer (Developer 3), from `rebuild/opsx-v3` at `749ae2d`, after reading
`docs/DEVELOPER_HANDOVER.md`, `PHASES_2_5.md` and the billing code. The owner said to start Phase 5 on 30 Nov ("check the
repo and understand all the work and start in phase 5"), while away from the lab. **The lab tunnel was down the whole
time**, so nothing below was checked against the lab's real billing data. Everything marked *lab check* waits for the owner.

---

## 1. What I understand OpsX to be

A self-hosted SOC engineering assurance platform. For each customer and managed service it answers: what we
promised, what is configured, what is observed, and what evidence proves it. Missing evidence is Unknown, never green.
An integration that is down is not a customer that is down. Writes go through approved operations run by the
operator process; reads go through fixed, least-privilege channels.

## 2. State of Phases 1–4 (from the handover, compared with the code)

| Phase | Handover status | What I checked |
|---|---|---|
| 1 Navigation | Partial, not accepted. The owner dislikes the result; R19 recheck open | `nav.ts` registry and redirects present |
| 2 Splunk Control | Accepted for the lab (core); UX feedback open (live status, progress, guided set-up) | Code present; wrapper tests in the baseline run |
| 3 Search Studio | Implemented, partly lab-verified | Code present |
| 4 Config + File Explorer | Read-only foundation partly lab-verified; `7400400` additions not lab-verified; editing deferred and off | Code present; reader tests in the baseline run |

**Suites at the start of this shift**, at `749ae2d`: all match the handover's claims.

| Suite | Result |
|---|---|
| Server | 660/660 |
| tsc | clean |
| Web logic tests | 78/78 |
| Web build | passes (after `npm ci` in `web/` from the lockfile: `elkjs` was missing from a stale local `node_modules`) |
| Splunk control wrapper | 29/29 |
| Config reader | 105/105 |
| File reader | 64/64 |

**Still open in Phase 4** (handover §7.1), in my recommended order:
1. The owner reinstalls both readers on Splunk 01 and runs the acceptance list (handover §6.4). Nothing else in Phase 4
   is trustworthy until this is done.
2. Confirm or reject the `/home/ubuntu/opsx-lab` ACL.
3. Decide Q11 and Q12 (roles per server; reader scope and protected paths).
4. Build the customer-based workspace (*Customer → Server → Files → Configuration / Diagnostics / Evidence*) on the
   existing `FileExplorer` and the two APIs. This is UI only, and the two readers stay separate. It needs the owner's
   design answers first: where it lives, what Diagnostics holds, whether Search Studio links in.

**Security concerns to keep in view:**
- R14: the dev auto-login switch must go before real use.
- There is no per-user customer scope.
- Evidence can't be deleted.
- The deferred editing code must stay off.

None of these are touched by Phase 5.

## 3. What already exists for cost (reused, not rebuilt)

**Collection** (`server/src/aws/billing.ts`, run by `aws-collector` through `scheduler.ts`):
- A separate read-only billing connection, `aws_billing`.
- A hard daily Cost Explorer request budget, `daily_request_cap` (default 20, owner decision 5), counted per page.
- Refresh every `refresh_hours` (default 12).
- Each refresh reads these Cost Explorer parts:

  | Part | What it reads |
  |---|---|
  | `daily` | By service, from last month's start, before credits and refunds |
  | `by_region`, `by_account`, `by_record_type` | Monthly, 3 months |
  | `by_usage_type` | Service × usage type, monthly, 3 months |
  | `forecast` | Rest of the month, 80% interval |
  | `anomalies` | AWS anomaly detection, 60 days |

  Not counted against the Cost Explorer budget: `budgets`, `freetier` and `recommendations` (Cost Optimization Hub).
- Every part records its state: `ok`, `denied`, `not_enabled`, `failed` or `cap`.

**Analysis** (`cost-analysis.ts`):
- `reconcile()` gives every figure its definition, scope, period, source and read time, and marks it as AWS's number
  or an OpsX sum.
- It explains the differences between month to date, the record types, budgets and the forecast.
- `explainIncreases()` puts AWS anomalies, top usage types and inventory changes beside each 7-day increase. These are
  possible explanations, never a proven cause.

**Attribution:**
- `tag-rules.ts` with `aws_customer_tag_rules` (admin-approved `tag key = value → customer`).
- `aws_account_customers` (an account → its customers).

**UI:** `web/src/pages/AwsCost.tsx` (old style, 1,713 lines), embedded in the V3 AWS frame at `/aws/cost`.

## 4. Gaps against the Phase 5 scope

| Phase 5 asks for | Today | Plan |
|---|---|---|
| Actual charges and history | 3 months, monthly | **13 months** (Cost Explorer keeps 13–14), read at most once a day, since closed months don't change |
| Credits applied | This month's `Credit` record type | Applied per month for 13 months, from the same history read |
| Remaining credits and expiry | Not read | AWS Billing API **`GetCredits`** returns `remainingAmount`, `startDate`, `endDate`, `exhaustDate`, `creditType`, `applicableProductNames`, `creditStatus` per credit. Needs `@aws-sdk/client-billing` (**new dependency: owner approval**). Until then: "unavailable", never guessed |
| Budgets and remaining budget | Budget spend and limit | Remaining = limit − AWS's spend for that budget, labelled as an OpsX subtraction of AWS's numbers; per budget, never summed across budgets |
| Forecasts labelled as estimates | Yes | Keep. Add the 80% range everywhere it's shown |
| Estimated payable amount | Not shown | A **range**, never one number: low = paid so far after credits + rest-of-month forecast covered by remaining credits; high = the same with no further credits. Each bound states its assumption |
| Trends and comparisons | 7-day increases; MTD vs same days last month | Month-over-month for 13 months, by service and in total |
| Drill-down by account, Region, service, usage type | Yes (3 months) | Keep. Account and Region get 13 months through the history read |
| Drill-down by resource | No | Cost Explorer resource-level data needs an opt-in on the payer account (14 days, extra cost). **Not enabled; shown as unavailable.** Owner decision |
| Customer allocation by verified rules | Not built | §6 |
| Shared and unattributed shown separately | No | §6 |
| Increase explanations with evidence | Yes | Keep. Link each to its 13-month service trend |
| Savings with assumptions | Recommendations and idle resources | Show each AWS recommendation's own basis (estimated monthly savings, current cost, effort, restart, last refresh); idle resources stay "no price guessed" |
| Freshness and billing delay | Part states | One freshness line per figure: read time, AWS "estimated" flag, and that Cost Explorer data can lag up to ~24 h and the month is final only after AWS closes the bill |

## 5. Cost Explorer pricing and request budget

AWS's pricing page says each Cost Explorer API request costs **$0.01, and each page of a paginated result counts as a
request** (https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/). The cap bounds it: 20 a day is at
most $0.20 a day (about $6 a month).

Requests per refresh **today**:

| Part | Requests | Note |
|---|---|---|
| `daily` | 1–2 | |
| `by_region` | 1 | |
| `by_account` | 1 | |
| `by_record_type` | 1 | |
| `by_usage_type` | 1–2 | |
| `forecast` | 1 | |
| `anomalies` | 1 | |
| **Total** | **7–9** | With 2 refreshes a day: **14–18 of the 20** |

Phase 5 adds the following. Every new part runs **after** the existing parts, so the request budget protects what works
today:

| New part | Requests | When it runs |
|---|---|---|
| `history` (13 months: by service, before credits and refunds) | about 1–2 | At most once a day |
| `allocation` (by linked account, plus the allocation tag key when a tag rule exists; cost before credits; 3 months) | 1 | Each refresh |
| `credits` (`GetCredits`, Billing API, not Cost Explorer) | Not counted | At most once a day |

Saving: `anomalies` moves to at most once a day, because AWS runs anomaly detection daily. That saves 1 request a day.

**Net:** about +2 to +4 requests a day, so 16–22 a day. **Recommendation:** raise the lab cap to 30 (at most $0.30 a
day). With the cap at 20, the later parts may show "Request budget reached" on some days, and they say so rather than
showing stale data as current. The owner decides; nothing changes the cap automatically.

## 6. Customer allocation (AWS cost attributed, not a customer charge)

A month's cost is split into four buckets, which always add up to the total shown:
1. **By account:** a linked account whose `aws_account_customers` has exactly one customer. All its cost goes to that
   customer. Rule shown: "account belongs only to X".
2. **By tag:** in accounts with zero or several customers, cost grouped by the **allocation tag key** is assigned by
   the approved tag rules (`tag key = value → customer`, account-scoped rules respected).
   - One key only: if rules use several keys, the key with most rules is used and the others are listed as unused.
     Grouping by two keys counts the same cost twice.
   - The tag key must be **activated as a cost allocation tag** in the payer account, and AWS attributes cost to it
     only from activation onward. That is an owner action in the AWS console. OpsX never activates it.
3. **Shared:** cost in accounts with several customers that no tag rule assigns. It is never split by a guessed ratio.
4. **Unattributed:** cost in accounts with no customer, cost whose tag value has no rule ("tagged, no rule"), or a
   rule conflict.

Every customer figure says "AWS cost attributed by OpsX rules", with the rule list. It is never called a charge or an
invoice.

Prerequisite (handover §10): R18 (`opsx-splunk-02` attributed to the wrong customer) is about resource attribution. Cost
allocation by account and tag uses the same rules, so R18 should be fixed before customer figures are trusted. Until
it is, the Customers view carries a banner naming R18.

## 7. The page: Platforms › AWS › Cost, rebuilt in V3

One tab row, in this order:

| View | Shows | Answers |
|---|---|---|
| **Overview** | This month: spend before credits, credits applied, after credits (AWS numbers); forecast with its range (estimate); expected month total (OpsX sum); estimated payable range; budgets with remaining; credits remaining and expiry (or "unavailable"); freshness | Where do we stand this month, and is anything at risk? |
| **Trends** | 13 months, total and by service, credits per month, month-over-month; the daily chart for this and last month; increases with their evidence | How has spending moved, and why did it rise? |
| **Breakdown** | Drill-down: service → usage type (quantities), account, Region, record type, for the chosen month; resource level shown as unavailable | Where does the money go? |
| **Customers** | Allocation buckets per month, rules used, tag coverage, R18 banner | What does each customer's footprint cost us? |
| **Savings** | AWS recommendations with their stated basis; idle resources with no price guessed | Where can we save, and on what assumption? |
| **Data** | Billing connection, doctor, request budget used today, every part's state and read time, IAM policy | Can these numbers be trusted right now? |

The old page stays reachable until the owner accepts the new one.

## 8. Build order (each slice: tests, then build, then commit)

1. **Server data:** `history`, `allocation` and `credits` parts (the 13-month record types come from the existing
   `by_record_type` read, widened once a day). Gate history, credits and anomalies to once a
   day. Migration: allow the new dimensions and parts.
2. **Server model:** `finance.ts` (pure, tested), giving history, credits, budgets remaining, the payable range,
   allocation and freshness. `GET /aws/billing/:id/finance`.
3. **Credits reader:** `GetCredits` parsing (pure, tested), loaded only when `@aws-sdk/client-billing` is installed.
   IAM action added to the policy shown to the admin.
4. **Web:** the new Cost page with its six views.
5. **Docs:** `CODE_MAP.md`, `PHASES_2_5.md`, `V3_PROGRESS.md`, `OPEN_ISSUES.md`, handoff.

## 9. Owner decisions and lab checks

**Decisions:**
- D1: add `@aws-sdk/client-billing@3.1156.0` (same version as the other AWS clients) for remaining credits and expiry.
- D2: the lab's daily Cost Explorer cap: 20 today, 30 recommended.
- D3: the allocation tag key, and activating it as a cost allocation tag in the AWS Billing console (owner action).
- D4: resource-level cost data (opt-in, extra AWS cost): recommended off.
- D5: fix R18 before customer cost figures are used.

**Lab checks (owner, read-only):**
- L1: run the billing doctor; record which parts are `ok`, `denied` or `not_enabled`.
- L2: after one refresh, check the 13-month history against the Billing console's bills page for 2 closed months.
- L3: compare `Credit` record types with the Credits page in the console.
- L4: if D1 is approved, add `billing:GetCredits` (IAM action name to confirm in the Service Authorization Reference)
  to the billing role. **IAM change: owner only.**
