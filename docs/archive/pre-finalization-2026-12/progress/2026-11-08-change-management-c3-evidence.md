# 2026-11-08 · Change Management C3: evidence and attachments

Plan: `docs/CHANGE_MANAGEMENT_PLAN.md` C3. Evidence is optional; a request with a justification only is valid.

## What changed
- Migration `202611211000_change_evidence.sql`: `change_evidence` (frozen items) and `change_files` (attachments in
  PostgreSQL); timeline events of kind `evidence`.
- `server/src/assurance/change-evidence.controller.ts`: attach **an issue** (open or recovered, last 180 days, of the
  change's customer and resources), **a past period** (per check of the affected resources: healthy / degraded /
  broken / unknown counts, first and last problem with its explanation, the issues of the period; at most 31 days,
  never in the future), **the state now**, **the OpsX report**, **a link** (http / https only) or **a file**.
  Each stores collected_at, the period, the condition observed then (or "no evidence") and a snapshot; never
  recalculated. Removing keeps the record (who, when, why).
- Files (`change-files.ts`): PDF, PNG, JPEG, GIF, WebP, text, log, CSV, at most 10 MB; extension and content must
  agree (magic bytes, UTF-8 without NUL); plain file names; SHA-256 stored. Raw upload only on the upload route
  (API 10 MB, web proxy 11 MB; every other route keeps its limit). Downloads for signed-in users only, as attachments
  (images can be shown inline), `nosniff` and a sandboxed CSP; every download audited. `express` 5.3.0 declared
  explicitly (it was already installed through NestJS).
- Change page: Evidence section (kind, condition then, covers / taken at, collected, added by; "Show what OpsX
  recorded"; remove with a reason) and Add evidence (issue, past period, state now, OpsX report, file, link).

## Verified (throwaway stack + temporary Splunk, test data only)
A draft for `lab-fw01` with: a recovered issue; the period 2026-11-07 22:30 → now (Broken: 4 healthy, 2 degraded,
1 broken, 1 unknown, the late-host explanation, 2 issues); the state now (Degraded); the OpsX report; a link; a log
file and a PDF. Refused: a period ending in the future, a `javascript:` link, a renamed executable as `.pdf`, an
11 MB file (413). Download headers checked; link removed with a reason and still listed as removed. Server tests,
web build clean; the change page has no errors or sideways scrolling at 1440 and 390 px.
