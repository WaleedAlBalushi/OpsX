-- Backup storage (ADR-0016 amendment 4): the one S3 bucket OpsX's Restic repositories live in, and the result of its
-- last real test (roles, customer isolation, deletion protection, Restic). Roles are found by name in OpsX's own account.
-- Rollback: DROP TABLE backup_storage;
CREATE TABLE backup_storage (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  bucket TEXT NOT NULL CHECK (bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'),
  region TEXT NOT NULL CHECK (region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]$'),
  account_id TEXT NOT NULL CHECK (account_id ~ '^[0-9]{12}$'),
  test_state TEXT NOT NULL DEFAULT 'never' CHECK (test_state IN ('never', 'running', 'passed', 'failed')),
  test_result JSONB,
  tested_at TIMESTAMPTZ,
  test_data BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
