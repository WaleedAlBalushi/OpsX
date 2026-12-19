-- Admin Override (ADR-0013): an admin may authorize their own operation in permitted non-production environments,
-- recorded as an override, never as an approval. Rollback:
--   DELETE FROM operation_approvals WHERE decision = 'override';
--   ALTER TABLE operation_approvals DROP COLUMN environment; restore the decision CHECK to ('approve', 'reject');
--   restore operation_approvals_guard() from 202612061000_operations.sql;
--   ALTER TABLE operation_settings DROP COLUMN override_environments; ALTER TABLE spl_searches DROP COLUMN approved_override;

-- Where an admin may override. Production can never be listed.
ALTER TABLE operation_settings ADD COLUMN override_environments TEXT[] NOT NULL DEFAULT '{lab}'
  CHECK (override_environments <@ ARRAY['staging', 'test', 'lab']::TEXT[]);

ALTER TABLE operation_approvals DROP CONSTRAINT operation_approvals_decision_check;
ALTER TABLE operation_approvals ADD CONSTRAINT operation_approvals_decision_check
  CHECK (decision IN ('approve', 'reject', 'override'));
-- The environment the override was judged on (only for overrides).
ALTER TABLE operation_approvals ADD COLUMN environment TEXT;

-- Nobody decides on their own request, except an admin's override within the rules above (database check too).
CREATE OR REPLACE FUNCTION operation_approvals_guard() RETURNS trigger AS $$
DECLARE
  req UUID;
  rsk TEXT;
  allowed TEXT[];
BEGIN
  SELECT requested_by, risk INTO req, rsk FROM operations WHERE id = NEW.operation_id;
  IF NEW.decision = 'override' THEN
    IF req IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'an admin override is only for the admin''s own operation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND role = 'admin') THEN
      RAISE EXCEPTION 'only an admin can use an admin override';
    END IF;
    IF rsk = 'critical' THEN
      RAISE EXCEPTION 'critical operations need independent approvers';
    END IF;
    SELECT override_environments INTO allowed FROM operation_settings;
    IF NEW.environment IS NULL OR NEW.environment = 'production' OR NOT (NEW.environment = ANY (allowed)) THEN
      RAISE EXCEPTION 'admin override is not permitted in this environment';
    END IF;
    IF NEW.note IS NULL OR length(btrim(NEW.note)) < 10 THEN
      RAISE EXCEPTION 'an admin override needs a reason';
    END IF;
  ELSIF req = NEW.user_id THEN
    RAISE EXCEPTION 'the requester cannot decide on their own operation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Search studio: a version an admin approved for themselves (ADR-0013); multi-Splunk runs only in permitted environments.
ALTER TABLE spl_searches ADD COLUMN approved_override BOOLEAN NOT NULL DEFAULT FALSE;
