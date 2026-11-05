# 2026-11-05 · R4 Step A — Editable service catalog

**Why:** OpsX compares what we promised each customer with what we actually deliver. Until now Service & Packages only
displayed a package name and free-text lines — the promise could not be written down, edited or checked. Step A makes
the promise a real, versioned, approved record. Step B will compare it with what OpsX is configured to watch and what
the evidence shows (Expected → Configured → Observed).

## The three layers

| Layer | What it holds | Editing |
|---|---|---|
| **Service** | A managed service with several **requirements**, each with its own verification type: number of sources (log types only suggest candidates), reporting level, steady log type, event-driven log type (seen within N days — never judged by silence), ingestion allowance, retention, response targets, platform health, not automatically verifiable | Draft → publish; a published version never changes (edit = new version, same requirement keys) |
| **Package** | A bundle of service versions | Draft → publish; agreements pin the exact version |
| **Customer Service Agreement** | Base package (optional) + add-ons + custom requirements, with the customer's values and scope (connections, indexes, environment label), contract reference, **named contract owner**, effective from / to | Versions: draft → submitted (reason) → approved → in force on its date; the previous version stays in force until then |

**Approvals** (no approved agreement changes silently):
- Each change is classified: **contractual** (quantities, allowance, retention, response targets, services added or
  removed, package, contract reference, owner, dates) or **operational** (levels, log types, scope).
- Operational → a **SOC Lead or Admin**; contractual → the **contract owner named on the agreement in force** (or an
  Admin). Both when both changed. **Nobody approves their own change** (neither as author nor as submitter).
- Engineers can draft, edit and submit; they cannot approve.

**Manual confirmation:** a SOC Lead or Admin confirms a not-automatically-verifiable requirement with the supporting
reference and next review date; it shows **"Manually confirmed"**, never Healthy or "automatically verified".

**Existing data kept:** every package's free-text lines became one migrated service ("<package> · listed
commitments") of not-automatically-verifiable requirements, added to that package; every package assignment became a
**draft agreement v1** to review and submit. The old tables and the old package API stay.

## Where
- **Service & Packages:** Agreements (every customer, in force and in progress, waiting for whom) · Packages · Services
  · Coverage (unchanged until Step B).
- **Customer → Service agreement** tab: the agreement in force by service (Expected, Contract / Operational,
  verification: "Checked against evidence in R4 Step B" or the manual confirmation), the version in progress with what
  changes and who must approve, start a new version or move to a package, history.
- **Customer → Settings:** the old package picker is replaced by a link to the agreement.
- Worker: approved agreements go into force on their date (customer's time zone).

## Verified on a throwaway stack (deleted afterwards), 36 of 36

Real users with MFA (admin, two SOC Leads, an engineer); no Splunk needed.
- Migration re-run on existing data: free-text lines kept as 2 not-verifiable requirements, the old table untouched,
  the assignment became draft v1; the old package API still works.
- Services: an engineer cannot create one; an event-driven log type without a window is refused; publish; a published
  version cannot be edited; a new version keeps the requirement keys; a package cannot hold two versions of a service.
- First agreement: both approvals needed; an engineer cannot approve; a SOC Lead approves the operational part; a SOC
  Lead who is not the contract owner cannot approve the contract; the owner approves → in force.
- Change: quantity 5 → 6 with a date tomorrow → contract owner only, the changes listed; approved but the version in
  force stays; on its date the worker puts it in force and keeps the old one as history.
- The contract owner cannot approve their own change (an Admin can); an engineer cannot confirm manually; only
  not-verifiable requirements can be confirmed; every step audited.
- Pages: Agreements, Packages, Services, Coverage, the customer's agreement and settings at 390 / 768 / 1440 px, both
  themes — no errors, no page overflow (the Coverage matrix scrolls inside its card on a phone, as before).
- Found and fixed during the check: the old package API failed after the migration (no default for the new family id);
  the next review date was shown as a timestamp.

## Not in Step A (Step B)
Mapping real sources to requirements, Expected / Configured / Observed with the two gaps, candidates from evidence
rules, retention history ("not enough history yet" vs a confirmed gap), Coverage for all customers, Issues and reports.

## Tests
Server 266 (13 new in `catalog/rules.test.ts`), web 9, smoke 166, both builds clean.
