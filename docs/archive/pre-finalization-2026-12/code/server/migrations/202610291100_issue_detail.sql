-- Investigation detail ("Why?") travels with the issue.
-- Rollback: ALTER TABLE issues DROP COLUMN detail;
ALTER TABLE issues ADD COLUMN detail JSONB NOT NULL DEFAULT '{}';
