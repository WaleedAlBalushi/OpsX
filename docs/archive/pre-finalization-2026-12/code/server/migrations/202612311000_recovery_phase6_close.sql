-- Export to S3 removed (ADR-0026 amendment 3): Retrieve is the portability path. The export records go; the worker
-- removes what exports left under exports/ in the bucket once (opsx_installation.exports_retired_at). Backups, schedules,
-- repositories and recovery keys are not touched.

DROP TABLE IF EXISTS recovery_export_items;
DROP TABLE IF EXISTS recovery_exports;
ALTER TABLE opsx_installation ADD COLUMN IF NOT EXISTS exports_retired_at timestamptz;

-- A repository whose item no longer exists, retired by an admin after OpsX proved its files are in a newer backup of the
-- item that holds them now (ADR-0026 amendment 3): its snapshots are forgotten and pruned; the row stays as history.
ALTER TABLE backup_repos ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE backup_repos ADD COLUMN IF NOT EXISTS retired_by uuid REFERENCES users(id);
