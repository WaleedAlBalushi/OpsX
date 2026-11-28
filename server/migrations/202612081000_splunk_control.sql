-- Phase 2, Splunk Control Center (ADR-0011): Splunk service actions are operations like AWS ones (same queue,
-- policy, approvals, operator, audit). A Splunk row has no AWS account; its resource_id is the Splunk connection id.
-- splunk_controls: which server runs a Splunk instance and which dedicated control connection reaches it (admin-set).
-- Rollback: DELETE FROM operations WHERE target_kind = 'splunk'; DROP TABLE splunk_controls;
--           DROP INDEX operations_one_active_splunk; ALTER TABLE operations DROP CONSTRAINT operations_target_account,
--           DROP COLUMN situation_ref, DROP COLUMN target_kind; ALTER TABLE operations ALTER COLUMN account_ref SET NOT NULL;

ALTER TABLE operations ADD COLUMN target_kind TEXT NOT NULL DEFAULT 'aws' CHECK (target_kind IN ('aws', 'splunk'));
ALTER TABLE operations ALTER COLUMN account_ref DROP NOT NULL;
ALTER TABLE operations ADD CONSTRAINT operations_target_account CHECK ((target_kind = 'aws') = (account_ref IS NOT NULL));
-- The problem an action was taken for (its timeline shows the action).
ALTER TABLE operations ADD COLUMN situation_ref UUID REFERENCES situations(id) ON DELETE SET NULL;
-- One running operation per Splunk instance (the AWS index can't see rows without an account).
CREATE UNIQUE INDEX operations_one_active_splunk ON operations (resource_id)
  WHERE target_kind = 'splunk' AND status IN ('prechecking', 'executing', 'verifying');
CREATE INDEX operations_situation_idx ON operations (situation_ref) WHERE situation_ref IS NOT NULL;

CREATE TABLE splunk_controls (
  splunk_connection_id UUID PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  -- A dedicated SSH user or SSM document that can only run the OpsX wrapper (docs/runbooks/splunk-control.md).
  control_connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'staging', 'test', 'lab')),
  enabled BOOLEAN NOT NULL DEFAULT true,
  -- The last service state OpsX read (what viewers see; engineers can read it live).
  last_status JSONB,
  last_status_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX splunk_controls_server_idx ON splunk_controls (server_id);
