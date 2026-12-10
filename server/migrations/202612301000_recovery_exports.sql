-- Portable exports (ADR-0026 amendment 2): saved backups prepared as ordinary files in S3 (exports/<id>/...), encrypted
-- to the recovery keys, for a move OpsX doesn't perform. One row per export, one per item in it. The Restic repositories
-- are only read. Expired or deleted exports keep their rows (history); their objects are removed.

CREATE TABLE recovery_exports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  prefix        text NOT NULL UNIQUE,                 -- exports/<date>-<short id>/
  selection     jsonb NOT NULL,
  as_of         timestamptz,                          -- null: the newest usable backup of each item
  state         text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'interrupted', 'done', 'failed', 'cancelled', 'expired', 'deleted')),
  keep_days     int NOT NULL CHECK (keep_days BETWEEN 1 AND 30),
  expires_at    timestamptz,
  requested_by  uuid REFERENCES users(id),
  requested_at  timestamptz NOT NULL DEFAULT NOW(),
  started_at    timestamptz,
  finished_at   timestamptz,
  heartbeat_at  timestamptz,
  attempt       int NOT NULL DEFAULT 0,
  bytes_planned bigint NOT NULL DEFAULT 0,            -- what the backups hold (before compression)
  bytes_done    bigint NOT NULL DEFAULT 0,            -- read from the backups so far
  s3_bytes      bigint NOT NULL DEFAULT 0,            -- what the export occupies in S3 (extra storage)
  progress      jsonb NOT NULL DEFAULT '{}',
  not_included  jsonb NOT NULL DEFAULT '[]',          -- selected but not exported, and why
  error         text,
  deleted_at    timestamptz,
  deleted_by    uuid REFERENCES users(id)
);

CREATE TABLE recovery_export_items (
  export_id   uuid NOT NULL REFERENCES recovery_exports(id) ON DELETE CASCADE,
  seq         int NOT NULL,
  server_id   uuid,                                   -- null: OpsX itself
  target_key  text NOT NULL,
  label       text NOT NULL,                          -- "<server> · <item>"
  folder      text NOT NULL,                          -- its folder inside the export
  package_id  uuid NOT NULL REFERENCES recovery_packages(id),
  complete    boolean NOT NULL,
  state       text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'done', 'failed')),
  objects     jsonb NOT NULL DEFAULT '[]',            -- [{key, name, kind, plainBytes, plainSha256, bytes, sha256, sourceSha256}]
  error       text,
  finished_at timestamptz,
  PRIMARY KEY (export_id, seq)
);

CREATE INDEX recovery_exports_open ON recovery_exports (state) WHERE state IN ('queued', 'running', 'interrupted');
