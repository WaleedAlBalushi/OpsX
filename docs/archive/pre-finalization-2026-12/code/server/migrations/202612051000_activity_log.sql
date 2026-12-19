-- Cloud Operations Phase 1 (docs/CLOUD_OPERATIONS_PLAN.md, ADR-0010): the unified Activity Log. One normalized,
-- append-only, hash-chained record per activity, copied by the worker from the sources that already exist (audit_log,
-- CloudTrail write events, confirmed AWS resource changes, workflow run results, OpsX change verification).
-- No foreign keys on purpose: removing an account, user or customer must never rewrite or block the history.
-- Rollback: DROP TABLE activity_events, activity_cursor; DROP FUNCTION activity_events_guard();
CREATE TABLE activity_events (
  id BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL,            -- when it happened (for confirmed changes: when OpsX observed it)
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL CHECK (source IN ('opsx', 'aws_cloudtrail', 'aws_change', 'workflow', 'change_verify')),
  source_event_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('opsx', 'aws')),
  category TEXT NOT NULL CHECK (category IN ('access', 'view', 'opsx', 'workflow', 'change', 'aws_call', 'aws_config')),
  actor TEXT,                                  -- NULL = the source doesn't prove who
  actor_user_id UUID,
  actor_type TEXT,
  aws_account TEXT,                            -- 12-digit account number
  aws_account_ref UUID,                        -- aws_accounts.id at the time
  region TEXT,
  customer_id UUID,
  customer TEXT,
  resources JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{type, id, name}]
  action TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('succeeded', 'failed', 'partial', 'cancelled', 'pending', 'unknown')),
  before JSONB,
  requested JSONB,
  after JSONB,
  approval_ref TEXT,
  run_id TEXT,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT,
  hash TEXT NOT NULL,
  UNIQUE (source, source_event_id)
);
CREATE INDEX activity_events_time_idx ON activity_events (occurred_at DESC, id DESC);
CREATE INDEX activity_events_res_idx ON activity_events USING gin (resources jsonb_path_ops);
CREATE INDEX activity_events_actor_idx ON activity_events (actor);

-- Append-only. Only the retention job may delete, and only rows older than 365 days.
CREATE FUNCTION activity_events_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('opsx.activity_retention', true) = 'on'
     AND OLD.occurred_at < NOW() - interval '365 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'activity_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER activity_events_append_only BEFORE UPDATE OR DELETE ON activity_events
  FOR EACH ROW EXECUTE FUNCTION activity_events_guard();

-- How far each source has been copied.
CREATE TABLE activity_cursor (
  source TEXT PRIMARY KEY,
  position TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
