-- Phase 4: configuration and file evidence attached to an investigation (situation). Additive only.
-- Rollback: DROP TABLE situation_evidence;

-- An excerpt OpsX itself read from a server (never text sent by a browser): which file or effective view, where, its
-- SHA-256 and change time at capture, the exact content kept (secrets were already hidden on the server), who and when.
-- Immutable: there is no update; it is evidence of what the file said at that moment.
CREATE TABLE situation_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  situation_id UUID NOT NULL REFERENCES situations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('file', 'effective')),
  source TEXT NOT NULL CHECK (source IN ('splunk_config', 'server_files')),
  target_id UUID NOT NULL,
  target_name TEXT NOT NULL,
  path TEXT,
  conf TEXT,
  stanza TEXT,
  app TEXT,
  lines TEXT,
  file_mtime TIMESTAMPTZ,
  file_sha256 TEXT,
  content TEXT NOT NULL CHECK (length(content) <= 65536),
  content_sha256 TEXT NOT NULL,
  hidden INT NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  captured_by UUID NOT NULL REFERENCES users(id),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX situation_evidence_situation_idx ON situation_evidence (situation_id, captured_at DESC);
