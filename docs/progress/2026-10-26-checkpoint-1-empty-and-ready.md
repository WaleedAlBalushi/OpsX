# Checkpoint 1 — Empty and ready (2026-10-26)

**Goal:** a production-shaped OpsX that installs empty, is secure from the first login, and lets a team
set up customers, packages and connections — with no fake data and no integrations yet.

## What was built
| Area | Delivered |
|---|---|
| Structure | v1 moved to `legacy/`. New `server/` (API + worker), `web/`, `cli/opsxctl`, `deploy/` |
| Accounts | First admin via one-time setup token; 4 roles (Viewer, Engineer, SOC Lead, Admin) |
| Sign-in | scrypt passwords (min 12 chars), MFA required for everyone (TOTP, replay-protected), temporary passwords must be changed, lockout after 5 failures for 15 min, 8 h sessions in httpOnly SameSite=Strict cookies |
| Protection | Deny-by-default guard (`@Public()` to opt out), CSRF header on every write, role checks per route, CSP and security headers |
| Audit | Every action logged with user, time and IP; table is append-only (DB trigger) |
| Secrets | AES-256-GCM with a master key; never returned by the API, never logged |
| Setup | Customers, service packages with expectations in 3 areas, package assignment, connections |
| Connection Doctor | Real DNS, network and TLS (expiry, trust) checks. Login / permission / test query reported as "Not run" until a connector exists — never as OK |
| Honesty | Overview reports assurance as **Unknown** with the reason. Areas that need evidence show "Waiting for evidence" |
| Worker | Heartbeat + session cleanup; each job isolated so one failure cannot stop the loop |
| Operations | `opsxctl init / start / stop / restart / status / logs / doctor / backup / url` |
| UI | Brand palette (navy / teal), light and dark, merged menu from the canvas, empty / loading / error states |

## How it was tested
- `server`: 10 unit tests (RFC 6238 TOTP vectors, password hashing, encryption tamper detection, sign-in stage order, doctor summary).
- `deploy/smoke-test.sh`: 32 end-to-end checks on a throwaway stack — setup token, CSRF, MFA enrolment, stage gating, roles, secret encryption at rest, secret never returned, doctor, audit append-only, lockout. **32/32 passed.**
- `opsxctl doctor` on the real stack: 0 failed, 0 warnings.

## Known limits (next steps)
- No QR code for MFA yet — users type the setup key (works with all authenticator apps).
- Fonts load from Google Fonts; air-gapped installs fall back to system fonts. Bundle fonts before production.
- `install.sh` (Database / Application / Single-node roles) not built yet — `opsxctl` covers single-node.
- Images are built locally; a registry and versioned releases come with `opsx-release`.
- TLS termination is expected in front of the web container; set `OPSX_COOKIE_SECURE=true` behind HTTPS.
