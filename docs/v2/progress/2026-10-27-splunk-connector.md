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
| Docs | `docs/integrations/splunk.md` — role, token, network, certificate steps |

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
