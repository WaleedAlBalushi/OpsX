-- Change Management C3 (docs/CHANGE_MANAGEMENT_PLAN.md): evidence attached to a change. Each item is frozen when it
-- is attached: when it was collected, the period it covers and the condition observed then; it is never recalculated.
-- Removing an item keeps the record (who removed it and why).

CREATE TABLE change_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  mime TEXT NOT NULL CHECK (mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'text/csv')),
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 10485760),
  sha256 TEXT NOT NULL,
  data BYTEA NOT NULL,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX change_files_change_idx ON change_files (change_id);

CREATE TABLE change_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'range', 'state', 'report', 'file', 'link')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  condition TEXT CHECK (condition IN ('healthy', 'degraded', 'broken', 'unknown', 'no_evidence')),
  period_from TIMESTAMPTZ,
  period_to TIMESTAMPTZ,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
  file_id UUID REFERENCES change_files(id) ON DELETE SET NULL,
  url TEXT CHECK (url IS NULL OR (length(url) <= 2000 AND url ~ '^https?://')),
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  removed_at TIMESTAMPTZ,
  remove_note TEXT
);
CREATE INDEX change_evidence_change_idx ON change_evidence (change_id, added_at);

ALTER TABLE change_events DROP CONSTRAINT change_events_kind_check;
ALTER TABLE change_events ADD CONSTRAINT change_events_kind_check CHECK (kind IN ('status', 'comment', 'edit', 'evidence'));
