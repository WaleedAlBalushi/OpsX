---
name: opsx-connector
description: Use when adding or changing an OpsX connector or integration (Splunk, AWS CloudWatch/SSM, Sentinel, Slack, email, Push API, OpenTelemetry) — its client, queries, credentials, Connection Doctor checks or tests. Not for UI-only changes.
---

# OpsX connector

A connector reads evidence from another system and maps it to OpsX's normalized model.

## Rules
1. **Read-only, least privilege.** Document the exact permissions needed (e.g. Splunk role capabilities, IAM actions). Never request admin.
2. **Timeouts and retries on every call.** A slow system must never stall the worker. Default: connect 5 s, read 30 s, 2 retries with backoff.
3. **Failure = integration failed, not customer down.** Return a typed result: `ok | auth_failed | permission_denied | timeout | unreachable | untrusted_certificate | unavailable | empty_result | bad_response`. Use `server/src/connectors/http.ts`; never send credentials to an untrusted, unpinned certificate.
4. **Keep both timestamps:** source/event time and observed time.
5. **Secrets:** taken from the encrypted secret store by reference. Never log them, never return them from the API, never put them in errors.
6. **Normalize at the edge.** Vendor field names stop inside the connector; the rest of OpsX sees the normalized model.

## Connection Doctor
Every connector implements the same 6 checks, used by both the UI and `opsxctl connector test`:
DNS → Network (port) → TLS (validity, expiry) → Login → Permission (each required capability) → Test query.
Each failed check returns a plain-English fix hint.

## Tests
- Record real responses once (lab) into `test/fixtures/<connector>/` with secrets and customer data removed.
- Test: success, empty result, auth failure, permission denied, timeout, malformed response.
- No fixtures in the product database.

## Done when
- [ ] Permissions documented in `docs/runbooks/<connector>-setup.md`
- [ ] Timeouts + typed errors + Connection Doctor implemented
- [ ] Fixture tests pass
- [ ] `security-review` run on the change
