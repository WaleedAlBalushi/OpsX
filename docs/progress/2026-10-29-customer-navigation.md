# 2026-10-29 · Going through customers, summary first

Feedback from 29 Oct: make it easy to go through the customers, and show the summary first with details one click away.

## What changed

| Where | What the engineer gets | Owner API |
|---|---|---|
| Everywhere | **Search** (Ctrl+K, Cmd+K or `/`): customers, Splunk servers, open issues, changes (`CR-12`), watched indexes, hosts and log types, and pages. With an empty box it lists customers worst first. | `GET /api/search?q=` |
| Sidebar | Each customer listed under **Customers** with a status dot and an open-issue count. All customers while there are 8 or fewer; above that, the 7 needing attention first, then "All N customers →". | `GET /api/portfolio` |
| Customers | Portfolio instead of a plain table: a state distribution, filters (All, Needs attention, On promise, Setting up), text filter, sort (worst first, name, licence use). Each card shows the three areas, today's licence use against the allowance, the worst open issue, 14 days of results and the next setup step. | `GET /api/portfolio` |
| Customer page | Previous / next buttons, a switcher with open-issue counts, position (2/3) and the `[` `]` keys. The open tab is kept when switching. "Why? →" on a failing check opens that check's own issue. | `GET /api/customers/:id/profile` (now returns `issue_id` per item) |
| Home | **Needs you now**: the three things to act on (worst open issues, then missing setup steps), plus a Licence column in the customer table. | `GET /api/issues`, `GET /api/portfolio` |
| Change Approval | `/changes?id=` opens one change, so search can link to it. | — |

## Rules kept

- **Areas:** the overall condition is the worst of Telemetry, Service and Infrastructure. A stale result counts as Unknown, and a customer with no checks is "Not checked", never Healthy.
- **Licence:** "Licence today" shows the allowance closest to its limit. When the newest result is older than 15 min it shows "not known now" instead of an old number.
- **Next step** comes from real setup state, checked in this order: no connection → no package → proposed checks waiting → nothing approved.
- **Search:**
  - read-only, capped at 6 per group;
  - `%` and `_` are matched as plain text;
  - hosts and log types match on their own name, not the index name in front of it.

## Verified

- Unit tests 106 passed; server and web builds clean.
- `deploy/smoke-test.sh`: 99 / 99 (6 new checks: portfolio, next step, search by customer and `CR-n`, `%` as text, sign-in required).
- Local preview database: portfolio and search answers checked by hand; screenshots of Home, Customers (light, dark, 390 px phone), the customer page, previous/next with `]`, and search open with and without a query. No console errors.

## Customer picker on every page (F2)

The top bar of every page has a customer picker. **All customers · summary** is the default and shows everyone. Picking one customer filters every page to that customer, so engineers can go through customers one at a time. **Show all** goes back.

**How it behaves**

- **Shared servers:** shared servers (no customer, e.g. a central Splunk) and their issues stay visible with one customer chosen, labelled "shared", because their problems affect that customer too.
- **Customer page:** opening a customer's page sets the picker to that customer. Changing the picker there moves to the other customer's page.
- **Memory:** the choice is remembered per browser only (`localStorage`). If the remembered customer no longer exists, the picker falls back to All.

**What each page shows when one customer is picked**

| Page | One customer |
|---|---|
| Home | `GET /api/control-tower?customerId=`: KPIs, table, servers (own + shared) and SLO chart for that customer |
| Issues, Situations, Playbooks, Changes | Own + shared issues and changes |
| Telemetry sources | Own sources |
| Ingestion & licence | **All customers:** a new summary of every customer's licence today (over, close to the limit, no allowance approved, with a link to add the contracted value). **One customer:** its 30 days |
| SIEM health, Servers, Dependency map | Own + shared servers |
| Coverage | That customer's column; totals recomputed for it |
| Reports | That customer's reports and change evidence |
| Packages | That customer's copy shown first (only if it has the package) |

**Verified:** 102 / 102 smoke checks (3 new for `control-tower?customerId`); 106 unit tests; screenshots of 13 pages in both modes; no console errors.
