-- Phase 4: Splunk Configuration Explorer, read-only (ADR-0014).
-- Additive only. Rollback (nothing else depends on it): DROP TABLE splunk_config_access;

-- Which server holds a Splunk instance's files, the separate read-only reader channel that reaches it (SSM document
-- OpsX-SplunkConfig or SSH user opsx-splunkconf, never the control or diagnostic one), and which roles may view.
CREATE TABLE splunk_config_access (
  splunk_connection_id UUID PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  reader_connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'staging', 'test', 'lab')),
  view_roles TEXT[] NOT NULL DEFAULT '{}'
    CHECK (view_roles <@ ARRAY['engineer', 'soc_lead', 'admin']::TEXT[]),
  enabled BOOLEAN NOT NULL DEFAULT true,
  -- What the reader last said about the installation (SPLUNK_HOME, version, which locations exist).
  last_info JSONB,
  last_info_at TIMESTAMPTZ,
  updated_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX splunk_config_access_server_idx ON splunk_config_access (server_id);
