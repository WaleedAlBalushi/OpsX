-- OpsX watches itself: one row per worker cycle (duration and how many checks ran). Kept 7 days.
-- Rollback: DROP TABLE worker_cycles;
CREATE TABLE worker_cycles (
  id BIGSERIAL PRIMARY KEY,
  worker_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  duration_ms INTEGER NOT NULL,
  failed_jobs INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX worker_cycles_started_idx ON worker_cycles (started_at DESC);
