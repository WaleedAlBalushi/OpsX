-- Playbook investigations on issues, change requests (recorded, never executed by OpsX), lab scenario runs.
-- Rollback: DROP TABLE lab_runs, change_requests; DROP TYPE change_status;
--           ALTER TABLE issues DROP COLUMN investigation, DROP COLUMN notified_at;

-- Result of the read-only playbook OpsX runs when the issue opens (and on request).
ALTER TABLE issues ADD COLUMN investigation JSONB;
ALTER TABLE issues ADD COLUMN notified_at TIMESTAMPTZ;

CREATE TYPE change_status AS ENUM ('requested', 'approved', 'rejected', 'done');

-- A person asks for a change, another person decides, the requester records that it was done.
-- OpsX only records the decision trail; it does not carry out the change.
CREATE TABLE change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  status change_status NOT NULL DEFAULT 'requested',
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  done_by UUID REFERENCES users(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ,
  done_note TEXT
);
CREATE INDEX change_requests_status_idx ON change_requests (status, requested_at DESC);

-- A lab scenario someone started by hand on the lab. Detection is computed from issues opened after started_at.
CREATE TABLE lab_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  note TEXT,
  started_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX lab_runs_started_idx ON lab_runs (started_at DESC);
