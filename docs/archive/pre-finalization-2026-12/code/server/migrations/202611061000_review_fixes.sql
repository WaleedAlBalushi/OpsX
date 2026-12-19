-- Review fixes (2026-11-03).
-- exception_level: a reporting proposal whose normal pauses do not fit its device level keeps that level; the level
--   its rhythm would fit is kept here, and only a person can approve it as a documented exception.
-- blind_missing_minutes / blind_checked_at: after a reporting alarm recovers, OpsX searches Splunk again for the blind
--   period, minute by minute: no data even now (lost), indexed later than the source's rhythm (late), or on time
--   (data had resumed: not blind).
-- signature / key_id: delivery proofs signed with an Ed25519 key derived from the master key (outside the database).
-- Rollback: ALTER TABLE baseline_items DROP COLUMN exception_level;
--           ALTER TABLE issues DROP COLUMN blind_missing_minutes, DROP COLUMN blind_late_minutes, DROP COLUMN blind_checked_at;
--           ALTER TABLE delivery_checks DROP COLUMN signature, DROP COLUMN key_id;

ALTER TABLE baseline_items
  ADD COLUMN exception_level TEXT CHECK (exception_level IN ('critical', 'high', 'standard', 'low'));
ALTER TABLE issues
  ADD COLUMN blind_missing_minutes NUMERIC CHECK (blind_missing_minutes >= 0),
  ADD COLUMN blind_late_minutes NUMERIC CHECK (blind_late_minutes >= 0),
  ADD COLUMN blind_checked_at TIMESTAMPTZ;
ALTER TABLE delivery_checks
  ADD COLUMN signature TEXT,
  ADD COLUMN key_id TEXT;
