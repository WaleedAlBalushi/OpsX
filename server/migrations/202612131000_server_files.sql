-- Server File Explorer, read-only (ADR-0015). Additive only. Rollback: DROP TABLE server_file_access;

-- Per registered server: the separate read-only file reader channel (SSM document OpsX-FileRead or SSH user
-- opsx-fsread) and which roles may view (engineer, SOC lead, admin; never viewers). Empty by default.
CREATE TABLE server_file_access (
  server_id UUID PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  view_roles TEXT[] NOT NULL DEFAULT '{}'
    CHECK (view_roles <@ ARRAY['engineer', 'soc_lead', 'admin']::TEXT[]),
  enabled BOOLEAN NOT NULL DEFAULT true,
  -- What the reader last said (host, OS, user it reads as, its groups, scope).
  last_info JSONB,
  last_info_at TIMESTAMPTZ,
  updated_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX server_file_access_connection_idx ON server_file_access (connection_id);
