-- Phase 4, P4.4: controlled editing of Splunk local .conf files (ADR-0014 addendum).
-- Additive only. Rollback: DROP TABLE splunk_config_drafts;
--   ALTER TABLE splunk_config_access DROP COLUMN edit_roles, DROP COLUMN applier_connection_id;
--   (applied changes stay in operations; their backups stay on the Splunk server under $SPLUNK_HOME/var/opsx/backups)

-- Who may propose changes (separate from viewing), and the separate apply channel (SSM document
-- OpsX-SplunkConfigApply or SSH user opsx-splunkapply). No apply channel = no editing.
ALTER TABLE splunk_config_access
  ADD COLUMN edit_roles TEXT[] NOT NULL DEFAULT '{}' CHECK (edit_roles <@ ARRAY['engineer', 'soc_lead', 'admin']::TEXT[]),
  ADD COLUMN applier_connection_id UUID REFERENCES connections(id) ON DELETE SET NULL;

-- Drafts live only in OpsX: saving one never touches the server. base_sha/base_text are what OpsX read from the server
-- when the draft was started (base_sha 'absent' for a new file); a request is refused if the file moved since.
CREATE TABLE splunk_config_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  splunk_connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 400),
  base_sha TEXT NOT NULL,
  base_text TEXT NOT NULL DEFAULT '' CHECK (length(base_text) <= 524288),
  content TEXT NOT NULL DEFAULT '' CHECK (length(content) <= 524288),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'requested', 'discarded')),
  operation_id UUID REFERENCES operations(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One open draft per person per file.
CREATE UNIQUE INDEX splunk_config_drafts_one_open ON splunk_config_drafts (splunk_connection_id, path, created_by) WHERE status = 'draft';
CREATE INDEX splunk_config_drafts_splunk_idx ON splunk_config_drafts (splunk_connection_id, updated_at DESC);
