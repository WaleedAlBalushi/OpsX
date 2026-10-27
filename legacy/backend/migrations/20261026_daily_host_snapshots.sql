CREATE TABLE IF NOT EXISTS daily_host_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date DATE NOT NULL,
  timezone TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_date, timezone)
);

CREATE INDEX IF NOT EXISTS idx_daily_host_snapshots_date
ON daily_host_snapshots(report_date DESC);
