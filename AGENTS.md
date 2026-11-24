# OpsX Next: contributor and coding-agent rules

Read `docs/00-README.md` first (design package and decisions), then only the files your task touches.
The previous OpsX (`/home/stone/OpsX`) is a **read-only reference**: never modify it from this project.

## Development pipeline (mandatory, both developers)

Every task follows `docs/rebuild/DEVELOPMENT_PIPELINE.md`: requirements → investigation → design → implementation →
code quality → automated tests → security → browser → server validation → acceptance → docs and handoff.
- Start: the latest `docs/rebuild/SHIFT_HANDOFF.md` entry, then `docs/architecture/REPOSITORY_MAP.md` before any
  code search. Copy `docs/rebuild/TASK_CHECKLIST.md` to `docs/rebuild/reports/` and fill it in.
- Check: `scripts/check.sh` while coding, `scripts/check.sh full` before "Locally Verified", `smoke` per milestone.
- Status words only: Implemented → Locally Verified → Server Verified → Accepted (owner). Never "tested" without
  the command and its result; never "done" below Accepted.
- Work on `rebuild/unified-soc-platform` (base `825bc16`) or a `rebuild/<area>-<task>` branch off it.

## Invariants (enforced in code and tests)

- No evidence ≠ healthy. Missing data is Unknown or "not connected", never green, never 0.
- No fabricated data in the product: fixtures live only in tests; simulated or lab data is always labelled.
- Every user action: authenticated, permission-checked (`@opsx/contracts` `can()`), and recorded as evidence
  (`appendEvidence`) in the same transaction as the change.
- Tenant isolation: every query runs through `withContext()` (PostgreSQL RLS, forced). A table with `tenant_id`
  must have an RLS policy reading `opsx_tenants()`; the schema test fails otherwise. Foreign IDs answer 404.
- Secrets: sealed with the keyring (`seal`/`open`), never logged, never returned, never in git or evidence.
- Accepted ≠ done, started ≠ verified, backed up ≠ recoverable, correlated ≠ caused.
- Long-running or multi-step work runs as a Temporal workflow; activities must be safe to run twice.
- Every AWS change is an operation: preview (OpsX's own read) → policy + approvals (requester ≠ approver) → precheck
  (kill switch, lock, state hash) → sent once → read-back decides → evidence. No other code path writes to AWS.

## Layout

| Path | What |
|---|---|
| `packages/crypto` | secretbox v2 (key IDs), scrypt passwords, TOTP, evidence hash chain, tokens |
| `packages/contracts` | roles and `can()`, request schemas (Zod), response types, workflow names |
| `packages/db` | SQL migrations (source of truth, RLS), migrate runner, `withContext`, evidence writer, Drizzle schema |
| `packages/aws` | AWS client (credential cache, ledger middleware), collectors, engine, Region classes, doctor, policy and role templates |
| `packages/operations` | Operation catalog (typed actions, read-back verify), policy engine + D9 approval matrix, run semantics, EC2 port, Operator role templates |
| `packages/splunk` | Splunk REST reads (8089, pinned TLS), result parsing, doctor steps (ported from `main`) |
| `packages/assurance` | SOC rules, pure: checks, states, baselines, situations, known problems, KPIs, lab judging (ported from `main`) |
| `packages/backup` | Recovery points: chunks, AES-256-GCM, signed manifest, verification, stores (disk, S3), tar export |
| `apps/api` | NestJS API (`/api/v1`), serves the built web app; never holds AWS credentials |
| `apps/worker` | Temporal worker: `OPSX_WORKER_QUEUES=platform` (OpsX jobs), `discovery` (AWS reads, read-only role) , `operations` (AWS changes: the only one that assumes Operator roles) or `mobility` (backups: the only one with the artifact store) |
| `apps/web` | React + Vite + Tailwind v4 + shadcn/ui |
| `deploy/` | Compose stack, db init, smoke test |
| `cli/opsxctl` | init, start, stop, status, logs, url, backup |

## Commands

```bash
scripts/check.sh [quick|full|smoke]            # pipeline checks; summary in .pipeline/ (DEVELOPMENT_PIPELINE.md §4)
npm run build                                  # all packages and apps
npx vitest run --project unit                  # unit tests
bash scripts/integration.sh                    # integration tests on a throwaway PostgreSQL
bash deploy/smoke-test.sh                      # end-to-end on a throwaway stack (kills the worker mid-run)
cli/opsxctl init | start | status | backup     # dev / single-host stack (http://127.0.0.1:5280)
```

npm 9.2 on this host crashes on workspaces: install with `npx -y npm@10.9.2 install` (`.npmrc` sets
`legacy-peer-deps`; Temporal's peers `protobufjs@8` and `long` are declared at the root).

## Change rules

1. Migrations: add `packages/db/migrations/NNNN_name.sql`; never edit an applied one (checksums are enforced).
2. Pin exact dependency versions that are at least two weeks old.
3. New page: shadcn components + `components/opsx` (`DataState`, `StatusText`, `Kpi`); every state handled.
4. Say what is built, planned or unverified; never present a planned capability as working.
5. Never commit or push without the owner's OK.
6. Code is formatted with prettier (`.prettierrc.json`); `scripts/check.sh` fails on unformatted code or a secret.
7. Structural changes update `docs/architecture/REPOSITORY_MAP.md` in the same change.
