# OpsX — Weekly Execution Plan

**Week:** Monday 19 October – Sunday 25 October 2026  
**Primary working days:** 19–23 October 2026  
**Status:** Planned / in progress — **not a completion report**  
**Focus:** Splunk Enterprise **on-premises** and the SOC Engineering daily **non-reporting-host sheet**.

## 1. This week’s goal

Turn the existing lab into a **believable daily SOC Engineering workflow**: use replayed BOTSv3 events flowing into actual Splunk, identify expected hosts that have stopped reporting, show findings and related tickets in OpsX, and generate a dated sheet engineers can review and export.

**Success is one verified end-to-end workflow, not a collection of small isolated features.**

## 2. Decisions already agreed

- **Splunk Enterprise on-prem comes first.** Do not implement Sentinel or other cloud SIEM integrations this week.
- **BOTSv3 is the operational test input**, replayed into lab Splunk and read through the normal OpsX connector. No hardcoded green/red monitoring states or fake customer-production claims.
- **Remove “Simulation Lab” from normal sidebar navigation**, not its underlying replay tools or test harness. Label development controls and replay provenance clearly.
- **Daily sheet:** list all expected hosts and identify the non-reporting ones, preserving last-seen timestamps, thresholds, evidence quality and customer ownership.
- **Reuse:** the existing source-freshness checks, customer baselines, issue/ticket workflow, Splunk connector, React workspace and Recharts.
- **Phase 4 remains frozen** until explicit authorization. No authentication/RBAC or production-hardening implementation in this plan.

## 3. Delivery milestones

| Priority | Milestone | Concrete deliverable | Acceptance check | Status |
|---|---|---|---|---|
| P0 | A. Workspace cleanup and scope | Operational sidebar focused on customers, SIEM, infrastructure, tickets and reports; separate developer lab access | No normal Simulation Lab sidebar item; replay still functions in the development environment | Not started |
| P0 | B. Splunk on-prem evidence review | Validate current Splunk connection, index/host mappings, source freshness, licence measurements and classified `_internal` diagnostics | Data shown is measured, timestamped and correctly scoped; connector failure does not imply host down | Not started |
| P0 | C. Daily non-reporting-host sheet | Dated daily snapshot based on expected customer host inventory vs actual Splunk last-event evidence; review table and Excel export | Each expected host is represented; reporting/non-reporting/unknown are distinguished; report date, timestamps, thresholds and customer are visible; export opens correctly | Not started |
| P0 | D. Ticket and report linkage | Non-reporting findings link to existing customer issues and source evidence; no duplicate tickets | Repeated runs do not duplicate current-scope issues or daily sheets; unknown evidence cannot falsely resolve incidents | Not started |
| P0 | E. Full workflow demo and regression | One reproducible source-stop → not-reporting → report/ticket → resumed-reporting scenario | Backend/frontend builds and relevant tests pass; UI and export are verified; scenario evidence is recorded | Not started |
| P1 | F. Wider assurance review | Review existing licence, SIEM-error, infrastructure and expected-vs-actual service coverage | Gaps recorded and prioritized; do not rebuild existing features without evidence | Stretch |

## 4. Daily execution outline

| Target | Work package |
|---|---|
| **Mon 19 Oct** | Confirm current local branch/code and existing baselines, Splunk source mapping, UI ownership; agree daily-sheet data contract and acceptance examples. |
| **Tue 20 Oct** | Reshape operational navigation and validate on-prem Splunk/source reporting evidence, including `UNKNOWN` behavior. |
| **Wed 21 Oct** | Implement report query + dated snapshot persistence, expected-host matching and configurable freshness cutoff. |
| **Thu 22 Oct** | Implement daily-sheet UI, customer/status filters, ticket references and Excel export; verify exported fields. |
| **Fri 23 Oct** | Run failure/recovery scenario, builds/tests and manual browser check; update API/current-state/feature docs; record verified outcomes. |
| **24–25 Oct** | Optional review/buffer only; move unfinished work into next week’s report instead of claiming completion. |

The dates are **targets**, not verified completion times. Reprioritize together if data mapping or replay realism needs more work.

## 5. Daily sheet: minimum agreed data

**Report scope:** one report date and timezone, one snapshot cutoff, all active expected customer hosts, with default view filtered to not-reporting/unknown.

| Column | Meaning |
|---|---|
| Customer / environment / host | Baseline owner and expected source identity; no invented host assignments |
| Reporting state | `REPORTING`, `NOT_REPORTING`, or `UNKNOWN` |
| Last event at / age | Real Splunk event-time evidence and computed reporting gap, when reliable |
| Reporting threshold | Explicit per-source baseline or approved lab threshold |
| Evidence health | Connector availability, observed/evaluated timestamps and partial/stale confidence |
| Related issue | Existing OpsX ticket reference if one is present |
| Review details | Notes or investigation reference where available |

**Decision rules:** Missing expected sources with trustworthy Splunk evidence can be not-reporting; failed/inaccessible integration or unavailable baseline/evidence stays **UNKNOWN**. An old event does not by itself prove the physical host is down. Never treat missing values as zero or fabricate last-seen times. Keep event time distinct from collection time.

**Storage/export:** Preserve daily snapshots so yesterday’s sheet does not silently change with today’s events. Rerunning the same report must be idempotent or create clearly versioned snapshots. Deliver a downloadable `.xlsx` sheet; if an implementation dependency is needed, decide explicitly before adding it.

## 6. Existing implementation to reuse (verify locally)

- Splunk lab connector and BOTSv3 replay with synthetic customer scope.
- `SOURCE_FRESHNESS` baseline and observation assurance, including recent observations and tickets.
- Customer licence attribution, limit evaluation, automatic issue generation and License & Ingestion graphs (recent WSL work; may not exist in GitHub `main`).
- Customer Ticket Center, workspace sidebar and read-only API patterns.

**Documentation warning:** As of this plan, GitHub `main` is not guaranteed to include the latest local licensing/reporting changes. Inspect the local working tree before implementation. This section records user-reported functionality, **not a fresh full-repo runtime audit**.

## 7. Verification and evidence checklist

- [ ] Confirm source identity mapping and expected-host count per customer.
- [ ] Prove the report derives last-event values from Splunk (or records `UNKNOWN` when inaccessible).
- [ ] Verify no-source, stale-source, connector-failure and resumed-reporting scenarios.
- [ ] Verify one dated report can be reopened and exported with correct timestamps/timezone.
- [ ] Verify source findings and ticket history are consistent and not duplicated.
- [ ] Verify backend/frontend builds, relevant tests, and manual browser route and theme checks.
- [ ] Update relevant API, assurance, UI, current-state and feature-matrix docs with **actual** results.

## 8. Scope boundaries and risks

- Not this week: cloud-based SIEM connectors, wholesale architecture rewrite, uncontrolled remote remediation, Phase 4 hardening.
- Splunk host names and OpsX baseline component identifiers may not align; map explicitly and surface unmapped/ambiguous sources.
- BOTSv3 event timestamps are historical and replay time is simulated. Record the difference, rather than presenting it as production traffic.
- A Splunk HEC acknowledgement does not independently establish indexed events. Verify searches if claiming indexed reporting.
- Avoid treating raw-event size estimates as official licensed-byte totals or labeling partial attribution complete.

## 9. Friday review / handoff (fill after work)

**Verified deliverables:** TBD  
**Evidence (commands, screenshots, test output):** TBD  
**Blocked items and decisions:** TBD  
**Carry-over to next week:** TBD  
**Next-week plan link:** TBD

