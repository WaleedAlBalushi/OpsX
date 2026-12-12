-- Backups to S3 with Restic (ADR-0016 amendment 4, stages 6.3–6.8). One Restic repository per application in the backup
-- bucket; OpsX keeps its password sealed (master key) and escrowed in the bucket for the recovery keys. A package of an
-- S3 backup is a set of Restic snapshots (its index lists them); the S3 store is made by OpsX itself (builtin 's3').
-- Rollback: ALTER TABLE recovery_packages DROP COLUMN repo_id, DROP COLUMN data_added, DROP COLUMN duration_seconds,
--           DROP COLUMN backup_type; DROP TABLE backup_repos; DELETE FROM recovery_stores WHERE kind = 's3';
--           then restore the three recovery_stores checks without 's3'.
ALTER TABLE recovery_stores DROP CONSTRAINT IF EXISTS recovery_stores_kind_check,
  DROP CONSTRAINT IF EXISTS recovery_stores_check, DROP CONSTRAINT IF EXISTS recovery_stores_builtin_check;
ALTER TABLE recovery_stores ADD CONSTRAINT recovery_stores_kind_check CHECK (kind IN ('opsx', 'folder', 's3')),
  ADD CONSTRAINT recovery_stores_check CHECK ((kind = 'opsx' AND agent_url IS NOT NULL) OR (kind = 'folder' AND folder IS NOT NULL) OR kind = 's3'),
  ADD CONSTRAINT recovery_stores_builtin_check CHECK (builtin IN ('opsx', 'server', 's3'));

CREATE TABLE backup_repos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  app_key TEXT NOT NULL,
  -- The S3 folder: repos/<customer_id>/<server_id>/<app_slug>/ (customer fixed when the repository was made; nil = none).
  customer_id UUID NOT NULL,
  app_slug TEXT NOT NULL CHECK (app_slug ~ '^[a-z0-9][a-z0-9._-]{0,62}$'),
  bucket TEXT NOT NULL,
  region TEXT NOT NULL,
  password_sealed TEXT NOT NULL,
  escrow_keys TEXT[] NOT NULL DEFAULT '{}',
  escrowed_at TIMESTAMPTZ,
  initialized_at TIMESTAMPTZ,
  stored_bytes BIGINT,
  stats_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ,
  check_ok BOOLEAN,
  check_detail TEXT,
  forgotten_at TIMESTAMPTZ,
  pruned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (server_id, app_key),
  UNIQUE (bucket, customer_id, server_id, app_slug)
);

ALTER TABLE recovery_packages ADD COLUMN repo_id UUID REFERENCES backup_repos(id) ON DELETE SET NULL,
  ADD COLUMN data_added BIGINT, ADD COLUMN duration_seconds INT,
  ADD COLUMN backup_type TEXT CHECK (backup_type IN ('config', 'data', 'complete'));
