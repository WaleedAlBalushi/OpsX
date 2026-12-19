-- Workflow Studio U7 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md): policies and approvals.

-- A run can wait for a person; a step can wait too.
ALTER TABLE workflow_runs DROP CONSTRAINT workflow_runs_status_check;
ALTER TABLE workflow_runs ADD CONSTRAINT workflow_runs_status_check
  CHECK (status IN ('queued', 'running', 'waiting', 'completed', 'partial', 'failed', 'cancelled', 'timed_out'));
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_status_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_status_check
  CHECK (status IN ('running', 'ok', 'failed', 'skipped', 'waiting'));

-- Policy per allowed command and per integration package: the lowest role of the person who starts the run, and
-- whether every use waits for a SOC lead or admin (not the person who started the run).
ALTER TABLE command_rules
  ADD COLUMN min_role TEXT NOT NULL DEFAULT 'engineer' CHECK (min_role IN ('engineer', 'soc_lead', 'admin')),
  ADD COLUMN needs_approval BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE integration_packages
  ADD COLUMN min_role TEXT NOT NULL DEFAULT 'engineer' CHECK (min_role IN ('engineer', 'soc_lead', 'admin')),
  ADD COLUMN needs_approval BOOLEAN NOT NULL DEFAULT false;

-- One approval per step (per target and item). The run waits while it is pending and resumes from its checkpoints.
CREATE TABLE workflow_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  target_key TEXT NOT NULL DEFAULT '',
  item_key TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  request JSONB NOT NULL DEFAULT '{}'::jsonb,   -- exactly what will happen: command and server, operation, message
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (run_id, node_id, target_key, item_key),
  CHECK (decided_by IS NULL OR requested_by IS NULL OR decided_by <> requested_by)
);
CREATE INDEX workflow_approvals_pending_idx ON workflow_approvals (status, expires_at);
