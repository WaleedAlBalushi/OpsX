# Splunk connector — Connection Doctor (2026-10-27)

**Goal:** a Splunk connection added in OpsX proves, end to end, that OpsX can log in, has the right read-only
permissions and can search — before any discovery or monitoring is built on top.

## What was built
| Area | Delivered |
|---|---|
| HTTP client (`server/src/connectors/http.ts`) | Timeouts, retries only on unreachable/timeout, 5 MB cap, typed failures |
| Certificate pinning | Token is only sent after the certificate is CA-trusted or pinned by an admin (`connections.tls_fingerprint`) |
| Splunk connector (`server/src/connectors/splunk.ts`) | Real Login, Permission and Test query steps; warns on over-privileged accounts |
| API | `POST/DELETE /api/connections/:id/trust-certificate` (admin, audited, re-checks the live certificate) |
| UI | Fingerprint and *Trust this certificate* in the Doctor; *Forget certificate*; pinned state in the list |
| Docs | `docs/runbooks/splunk-setup.md` — role, token, network, certificate steps |

## How it was tested
- Unit tests: 29 passed (19 new — fake splunkd from fixtures: success, bad token, no token, wrong user, admin account,
  `_internal` unreadable, no `search`, empty result, non-Splunk answer, timeout, unreachable, pin logic).
- Self-signed HTTPS check: unpinned → refused and the server never received the token; fingerprint equals OpenSSL's;
  pinned → OK; wrong pin → refused.
- `deploy/smoke-test.sh`: 34/34 (2 new: trust refused without TLS, Splunk login step runs for real).

## Not yet done
- First run against the AWS lab (Splunk 01 Aster, Splunk 02 central monitor), then record real fixtures.
- Discovery and the proposed baseline (next milestone).

## First lab run (same day)
- **Splunk 01 – Aster:** all six checks OK. Login as `opsx_reader` (roles `opsx_license_reader`, `user`); `search`,
  `list_health`, `_internal` readable; `opsx_aster` 53,075 events in 24 h, newest 3 s old. Certificate pinned after
  comparing the fingerprint on the server itself.
- **Splunk 02 – Central monitor:** login OK (role `opsx_monitor_reader`), but every search answered **HTTP 503**.
  The Doctor called it a bad response and suggested checking the port — misleading, since login worked. Fixed: 503 is
  now `unavailable`, and Splunk's own error text is shown with likely causes (disk space for searches, search limits,
  licence block). Root cause on Server 02 still to be found.

## Result after fixing Server 02
- Server 02 root cause (found from Splunk's own log via the new error message): free disk 4.9 GB, below Splunk's
  5,000 MB minimum for the search dispatch directory, so **every** search on that Splunk was refused — not only OpsX's.
  The space was taken by a 4 GB unused swap file. Swap shrunk to 1 GB (now in `/etc/fstab`); 7.9 GB free.
- **Both connections now pass all six Doctor checks.** Splunk 02 (`opsx_monitor_reader`) sees index `main`.
- Lesson for monitoring: "search headroom" (free disk vs Splunk's `minFreeSpace`) must be a check that turns
  Degraded *before* searches stop.
- Home page wording updated: assurance stays **Unknown** because no assurance checks run yet, not because no
  connector exists.
