---
name: opsx-migration
description: Use when changing the OpsX database — new tables, columns, indexes, constraints, data backfills or migration files. Not for query-only changes.
---

# OpsX database migration

## Rules
1. **One migration = one purpose.** Name: `YYYYMMDDHHMM_<short_purpose>.sql`.
2. **Never edit a migration that has been applied anywhere.** Add a new one.
3. **Safe for running systems:** add columns as nullable or with defaults; create indexes concurrently on large tables; split destructive changes (add → backfill → switch → drop later).
4. **Every migration has a rollback plan** (down script or written steps).
5. **No seed or demo data** in migrations. Reference data only if the product truly needs it (e.g. role names).
6. Keep `created_at` / `updated_at`, and both source and observed timestamps for evidence tables.
7. Tenant/customer scoping on every customer-owned table.
8. Secrets never stored in plain columns — use the secret store reference.

## Check before merge
- Applies cleanly on an empty database **and** on a copy of the current one.
- `opsxctl backup` runs before it in upgrades.
- Rollback tested once.
