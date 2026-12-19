# ADR-0025: Customer ingestion allowance, Splunk licence and index allowances

Status: Accepted, 6 Dec 2026 (owner's request after onboarding Aster Finance)

## Context

OpsX had one ingestion limit: a daily allowance per index (`ingestion_allowance`). A contract limits a customer's
whole daily ingestion, not one index. The Splunk licence (what Splunk enforces) could not be read on connections made by
the connection command: OpsX's Splunk role lacked `license_read` (Splunk answered 403). A shared Splunk's indexes could
not belong to any customer.

## Decision

Three limits, kept apart; none is derived from another:

| Limit | What | Where it comes from | Checked |
|---|---|---|---|
| **Customer allowance** (`customer_allowance`, subject `customer`) | The contract's daily total over all the customer's data | Entered by a person (admin, SOC lead), versioned and audited. Never learned | Yes: Healthy < 80 %, Degraded ≥ 80 %, Broken ≥ 100 % (same rule as before) |
| **Splunk licence** | What each Splunk is licensed for and has used today | `GET /services/licenser/{groups,stacks,pools}` (needs `license_read`) | Shown, not a customer check (a shared licence covers several customers) |
| **Index allowance** (`ingestion_allowance`) | Optional limit for one index | Entered by a person, or proposed from the central monitor | Yes, as before. Sits inside the customer allowance; never added to it |

What counts for a customer (no guessing, no double counting):

- A **dedicated** Splunk (connection owned by the customer) counts whole: every index in its `license_usage.log`.
- On a **shared** Splunk (connection without a customer) only the indexes a person assigned to the customer count
  (`customer_indexes`, one customer per index per Splunk). Unassigned indexes count for nobody.
- Two connections presenting the same certificate are one Splunk, counted once. An assignment on a Splunk that is
  already counted whole is ignored.
- If any part cannot be read, today's total is **Unknown** (never a smaller number). The oldest "newest licence-log
  entry" decides freshness.

Index checks (silence, volume, index allowance) also find an index assigned on a shared Splunk (`OWNS_INDEX`).

The customer setup pipeline (Onboarding & doctor) shows "Ingestion allowance" with a Set button. It does not block
Go live: some contracts have no cap.

Licence permission: `splunklink.py` grants `list_health` and `license_read` on every new connection. For an existing
connection the Connection Doctor warns and, when the account uses OpsX's own role `opsx_reader`, shows one command for
the Splunk server (curl to `127.0.0.1:<port>/services/authorization/roles/opsx_reader`; curl asks for the admin password
itself). The connection, token and history stay as they are.

## Consequences

- New table `customer_indexes` (migration `202612221000`). No change to existing baselines or results.
- Customer allowance data: `GET /api/customers/:id/ingestion` (today, 30 days, violations, Splunk licences),
  `GET|POST /api/customers/:id/ingestion-scope` (shared indexes). Saved with `POST /api/customers/:id/baseline`.
- One licence-log search per Splunk part per check round (every 5 min) for each customer with an allowance.
- Violations are days on which a check recorded Broken, kept with the allowance in force that day.
- Not done: splitting a shared Splunk's licence between customers; distributed Splunk where the licence manager's
  `_internal` isn't searchable from the connected search head (the total is then Unknown, never guessed).
