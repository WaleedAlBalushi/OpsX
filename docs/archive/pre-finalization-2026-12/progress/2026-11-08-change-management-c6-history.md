# 2026-11-08 · Change Management C6: history, search, retention

Plan: `docs/CHANGE_MANAGEMENT_PLAN.md` C6.

## What changed
- Migration `202611231000_change_history_retention.sql`: `change_settings` (keep change records 365 days after the
  change ended, execution logs 90 days; admins set 90–3650 and 30–365) and `change_logs` (verification runs whose
  result changed; email / Slack deliveries in C5).
- Worker job `change-retention` (daily): deletes logs past their days, and closed / rejected / cancelled changes
  (with their timeline, evidence, files and targets) past theirs; open changes are never removed; each removal is in
  the audit log (`change.retention_removed` with the numbers).
- `GET /api/changes`: search also matches people (requester, decider), the customer and timeline notes; date range
  (`from`, `to` on submitted); up to 2,000 rows. `GET /api/changes/export.csv` (same filters; formula injection
  neutralised; ISO dates; audited). `GET /api/changes/:id/logs`. `GET|PUT /api/changes/settings`.
- Change history page: submitted from / to, Download CSV, retention line (admins change it). Change page: Print
  (print layout hides navigation and actions).

## Verified (throwaway stack)
Settings: SOC lead refused, too short refused, admin saved and audited. Search by approver ("Lea": 6), by a timeline
note ("Forwarder": 5), future range: 0. CSV: headers, BOM, a title `=HYPERLINK("x")` exported as text. Retention: a
closed change back-dated two years and a 100-day-old log removed on the worker's run, the other 7 changes kept,
removal audited.
