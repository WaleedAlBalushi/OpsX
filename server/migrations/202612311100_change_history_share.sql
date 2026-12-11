-- Final improvements part 1 (owner, 11 Dec): Change History and "Send to manager". Every change is already recorded
-- (audit_log → activity_events, now for every writing request through the change recorder); this table keeps what an
-- engineer sent to a manager: a change that was done (with its result) or one proposed (with its evidence). No foreign
-- keys on purpose, as in activity_events: removing a user or customer never rewrites what was sent. Evidence is stored
-- with secrets removed (change-recorder.ts redact()).
-- Rollback: DROP TABLE change_shares;
CREATE TABLE change_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  from_user_id UUID,
  from_label TEXT NOT NULL,
  to_user_id UUID NOT NULL,
  to_label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('proposed', 'done')),
  title TEXT NOT NULL,
  reason TEXT,
  customer_id UUID,
  customer TEXT,
  resource JSONB,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_id BIGINT,
  activity_id BIGINT,
  page TEXT,
  delivery JSONB NOT NULL DEFAULT '[]'::jsonb,
  seen_at TIMESTAMPTZ
);
CREATE INDEX change_shares_to_idx ON change_shares (to_user_id, created_at DESC);
CREATE INDEX change_shares_from_idx ON change_shares (from_user_id, created_at DESC);
