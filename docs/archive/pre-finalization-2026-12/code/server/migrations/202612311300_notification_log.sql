-- Final improvements part 2 (owner, 11 Dec): email is the only notification channel (Slack removed). Every alarm and
-- backup notice OpsX emails is written here with its delivery status, so "was anyone told?" has an answer. Change
-- request emails keep their own record in the change's history; shared changes keep theirs in change_shares.
-- Existing Slack connections and their secrets are left as they are (nothing is deleted); OpsX no longer sends to them.
CREATE TABLE IF NOT EXISTS notification_log (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind        TEXT NOT NULL,          -- situation.opened | situation.worse | situation.resolved | backup.problem | test
  ref         TEXT,                   -- the situation id, when there is one
  subject     TEXT NOT NULL,
  recipients  INT NOT NULL DEFAULT 0,
  ok          BOOLEAN NOT NULL,
  detail      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS notification_log_at ON notification_log (at DESC);
