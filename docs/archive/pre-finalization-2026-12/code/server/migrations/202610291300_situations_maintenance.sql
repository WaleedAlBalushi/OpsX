-- Situations workflow (acknowledge, assign, notes, confirmed cause) and maintenance windows.
-- Rollback: DROP TABLE maintenance_windows, issue_notes;
--           ALTER TABLE issues DROP COLUMN acknowledged_by, DROP COLUMN acknowledged_at, DROP COLUMN assigned_to, DROP COLUMN cause;

-- Acknowledged ≠ recovered: the issue stays open until fresh evidence is Healthy.
ALTER TABLE issues ADD COLUMN acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE issues ADD COLUMN acknowledged_at TIMESTAMPTZ;
ALTER TABLE issues ADD COLUMN assigned_to UUID REFERENCES users(id) ON DELETE SET NULL;
-- Confirmed cause, recorded after recovery; teaches which playbooks and fixes work.
ALTER TABLE issues ADD COLUMN cause TEXT;

CREATE TABLE issue_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX issue_notes_issue_idx ON issue_notes (issue_id, created_at);

-- Planned work: notifications are muted for the scope, evidence and issues are still recorded.
CREATE TABLE maintenance_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at),
  CHECK (customer_id IS NOT NULL OR connection_id IS NOT NULL)
);
CREATE INDEX maintenance_windows_active_idx ON maintenance_windows (ends_at);
