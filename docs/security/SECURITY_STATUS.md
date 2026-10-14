# OpsX Security Posture and Production Readiness Gaps

**2026-10-14.** Current system is a **development/lab prototype** and must be network-isolated accordingly. This supplements existing `docs/security/SECURITY.md` (the older file explains initial intent and historical `.env` exposure/rotation).

## Critical outstanding issues

1. **No complete end-user authentication/SSO/RBAC** in current NestJS API. Customer IDs in paths are *not* access controls. Reads and ticket-write endpoints should not be accessible from untrusted users/networks.
2. **Ticket ownership/notes are user-writeable** with free-form engineer name; this is not a verified identity, trustworthy audit attribution or production-safe workflow.
3. **Lab TLS exceptions and credentials** exist in Splunk simulator; local unverified TLS context must never become production configuration. Review connector `rejectUnauthorized` settings with approved security configuration.
4. **Docker Compose publishes database port** `5433` and API `3000` for local development; production network exposure needs restriction and TLS/reverse proxy design.
5. **Historical BOTSv3 data, synthetic customers and source replay** are not production authorization/data governance validation. The lab should not use real customer credentials/data.
6. Change Approval is a **frontend-only prototype**; it has no authenticated approver, persisted event audit and approval/policy enforcement.

## Implemented good practices / boundaries

- Parameterized SQL is used in reviewed controllers, UUID/ID validation in several routes and explicit 404/409 paths for missing/conflicted resources.
- Provider-neutral connector design supports read-only Splunk data collection through search APIs; integration health is separate from monitored host state.
- Local environment values are intended in ignored `.env` rather than repository; `.env.example` placeholders only.
- No automatic production remediation / remote command execution in primary assurance design.
- Lab simulator queue control is separate local CLI, not arbitrary public API endpoint.

These reduce risk but do not replace end-to-end auth, network and secret review.

## Security implementation plan before pilot

- Approved SSO and role model (SOC analyst/engineer, admin, approver), central actor identity, short-lived sessions and CSRF strategy if cookies are used.
- Authorize every customer/environment/service/device query at backend with tenant/context validation and least privilege; deny cross-customer IDOR requests.
- Authorize every issue action and note; enforce allowed state transitions server-side and capture immutable actor identity.
- Introduce HTTPS with valid certificates, reverse proxy, CSP/CORS restrictions, API throttling, safe headers, proper cookie flags and request size limits.
- Use secret management and rotation; never log passwords, tokens, connection URLs with secrets or raw customer events unnecessarily.
- Review Splunk query injection constraints, provider permission scope, TLS settings, outbound network limits, collection load/rate control and error handling.
- Apply data minimization, per-field sensitive-data policy, retention, purge jobs, access logging and backup encryption; test restore and recovery.
- Scan npm dependencies and images; pin/review images; least-privilege/non-root containers where appropriate.
- CI for clean migrations, unit/integration/browser tests, auth tests, dependency/image scans, license review and audit of change logs.
- Threat model control-plane actions and external connectors; separation of dev simulation from real monitoring system.

## Safe demo posture today

Run in local isolated WSL/Docker; do not publicly expose ports. Use synthetic customers only; show that simulation/replay is labeled. No external callbacks or control of a real VPN. Treat screenshots and Git repo as potentially sensitive. Document the exact versions and permissions before sharing with industry stakeholders.

## Review invariants

- "Read-only integrations" does **not** mean all application endpoints are read-only; ticket PATCH/POST APIs exist.
- Connection success != customer service health.
- Observing a warning count != incident certainty.
- Original BOTSv3 timestamps and replayed timestamps have different provenance.
- Root cause and dependency impact are tentative without corroborating evidence.

**Do not mark OpsX production-ready until these critical security gates have accepted evidence and SOC Engineering/organization approval.**