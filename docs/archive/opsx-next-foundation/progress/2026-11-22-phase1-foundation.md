# 2026-11-22 · Phase 1: Foundation

Status: **built and verified on throwaway stacks**; dev stack running, awaiting the owner's own first setup.
Nothing committed yet (owner's rule).

## What was built

| Area | Delivered |
|---|---|
| Monorepo | npm workspaces: `packages/{crypto,contracts,db}`, `apps/{api,worker,web}` |
| Database | PostgreSQL 17, SQL migration `0001_foundation` (organizations, tenants, users, role bindings, sessions, environments, evidence chain, verification runs), checksum-enforced migrate runner |
| Tenant isolation | RLS **enabled and forced** on all 9 org/tenant tables; app role `opsx_app` (no BYPASSRLS, owns nothing); pre-session functions owned by a separate `opsx_auth` role; app-generated tenant IDs so RLS can see new rows |
| Auth | Setup token → first Platform Admin; scrypt passwords; mandatory TOTP enrolment; replay-protected codes; lockout after 10 failures (DB) + rate limits; session token rotated when MFA passes; idle (2 h) and absolute (12 h) expiry; one-time passwords for new users with forced change |
| Roles | Viewer, Engineer, Approver, Security Admin, Tenant Admin, Platform Admin; org-wide or per-tenant bindings; tenant admins grant only low roles in their own tenant; last Platform Admin protected |
| Evidence | Ported hash chain (one per tenant + one org chain), written in the same transaction as each action, secret-named fields scrubbed, append-only trigger (UPDATE/DELETE/TRUNCATE refused) |
| Durable jobs | Temporal (Postgres-backed) + platform worker; `chainVerification` workflow verifies every chain in batches, survives worker loss, records progress and a final evidence event |
| API | NestJS `/api/v1`: auth, tenants, environments, users, role bindings, activity, chains, verification runs, health; RFC 9457 problems; CSRF header; CSP and security headers; 404 for out-of-scope IDs |
| Web | Vite + React 19 + Tailwind v4 + shadcn/ui (21 components via the shadcn CLI); dashboard shell with collapsible sidebar (14 areas, 5 groups), breadcrumb, customer scope picker, platform health, light/dark; sign-in flow pages; Command Center, Customers & Integrations, Activity & Evidence, Administration built; 10 other areas shown as "Planned · Phase N" with their plan and no data |
| Ops | Dockerfile (Debian), Compose stack bound to 127.0.0.1, `cli/opsxctl` init/start/stop/status/logs/url/backup, smoke test |

## Acceptance evidence (Phase 1 criteria in D12)

| Criterion | Evidence |
|---|---|
| Two tenants, cross-tenant suite green | `packages/db/src/tenancy.int.test.ts` 13/13 (RLS forced, no unclassified table, read/write/move/evidence across tenants refused, other org sees nothing, tampering detected); `apps/api/src/api.int.test.ts` 18/18 (tenant engineer sees only A; B's items 404; scope header narrows; admin-only actions 403) |
| Login + MFA | API suite (setup, enrol, verify, replay refused, disabled user's sessions end); smoke test; manual browser run on the throwaway stack |
| Worker killed mid-job resumes | `deploy/smoke-test.sh`: worker killed after 1 event, run stayed `running` with progress kept, completed after restart, all 9 events verified, progress never reset |
| Audit chain verifies | Smoke test: intact run reports 0 broken; a record altered directly in the database is detected in the right customer's chain |
| Unit tests | 20/20 (secretbox rotation and tamper, RFC 6238 vectors, chain edits/removals/reorders, permission rules) |
| UI | Checked at 1440, 960 (sidebar collapses to icons) and 375 px, dark and light |

## Deviations from the design (owner to note)

1. **npm workspaces, not pnpm**: pnpm isn't installed and nothing was installed system-wide. npm 9.2 crashes on
   workspaces, so installs use `npx npm@10.9.2`; `legacy-peer-deps` with Temporal's peers declared explicitly.
2. **Drizzle is present but lightly used**: the SQL files define the schema (RLS, triggers, functions); a Drizzle
   schema exists and each transaction exposes a typed `db`, but Phase 1 queries are mostly explicit SQL.
3. **Temporal image**: `temporalio/auto-setup:1.29.7` (the last auto-setup release). Production split into
   `temporalio/server` + an admin-tools schema job is a Phase 8 item.
4. **Turborepo not added yet**: not needed at this size.
5. **No CI pipeline yet**: no CI system or remote is configured for this repository.
6. MFA enrolment shows the key and an `otpauth://` link, no QR image (no extra library).
7. Web bundle is one 666 kB chunk; code splitting later.

## Open items

- Owner: run the first setup on the dev stack (`http://127.0.0.1:5280`, token in `deploy/.env`), then remove the token.
- Decide repository hosting and CI (design decision 8).
- Phase 2 starts with AWS connections (ported collectors, ledger, Region activity classes).
