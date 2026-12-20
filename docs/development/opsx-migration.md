---
name: opsx-migration
description: Use when changing the OpsX database — new tables, columns, indexes, constraints, data backfills or migration files. Not for query-only changes.
---

# OpsX database migration

## Rules
1. **One migration = one purpose.** Name: `YYYYMMDDHHMM_<short_purpose>.sql`.
2. **Never edit a migration that has been applied anywhere.** Add a new one.
3. **Safe for running systems:** add columns as nullable or with defaults; each file runs in one transaction, so `CREATE INDEX CONCURRENTLY` isn't possible; split destructive changes (add → backfill → switch → drop later).
4. **Every migration has a rollback plan** (written steps in the header comment).
5. **No seed or demo data** in migrations. Reference data only if the product truly needs it (e.g. role names).
6. Keep `created_at` / `updated_at`, and both source and observed timestamps for evidence tables.
7. Tenant/customer scoping on every customer-owned table.
8. Secrets never stored in plain columns — use the secret store reference.

## Check before merge
- A comment above each new table says what it holds; run `node docs/tools/database.mjs <db container>` so the schema reference has it.
- Applies cleanly on an empty database **and** on a copy of the current one.
- `opsxctl backup` runs before it in upgrades.
- Rollback tested once.
