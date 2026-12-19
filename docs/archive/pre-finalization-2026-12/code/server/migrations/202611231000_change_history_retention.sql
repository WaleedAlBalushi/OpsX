-- Change Management C6 (docs/CHANGE_MANAGEMENT_PLAN.md): retention and execution logs.
-- Change records (request, timeline, evidence, files) are kept keep_change_days after the change ended (closed,
-- rejected, cancelled); execution logs (verification runs, email / Slack deliveries) keep_log_days. Open changes are
-- never removed. Admins change both.
CREATE TABLE change_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  keep_change_days INTEGER NOT NULL DEFAULT 365 CHECK (keep_change_days BETWEEN 90 AND 3650),
  keep_log_days INTEGER NOT NULL DEFAULT 90 CHECK (keep_log_days BETWEEN 30 AND 365),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO change_settings (id) VALUES (1);

CREATE TABLE change_logs (
  id BIGSERIAL PRIMARY KEY,
  change_id UUID REFERENCES change_requests(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind TEXT NOT NULL CHECK (kind IN ('verification', 'delivery')),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX change_logs_change_idx ON change_logs (change_id, at DESC);
CREATE INDEX change_logs_at_idx ON change_logs (at);
CREATE INDEX change_requests_ended_idx ON change_requests (status, COALESCE(closed_at, cancelled_at, decided_at));
