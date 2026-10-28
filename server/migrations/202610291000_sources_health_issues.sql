-- Customer day boundary, per-source telemetry and issues.
-- Rollback: DROP TABLE issues; ALTER TABLE customers DROP COLUMN timezone;
--           UPDATE baseline_items SET unit = 'MiB/day (UTC)' WHERE kind = 'ingestion_allowance';

-- The customer's day (for daily allowances) starts at midnight in this IANA time zone.
ALTER TABLE customers ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';

-- The allowance day now follows the customer's time zone instead of always UTC.
UPDATE baseline_items SET unit = 'MiB/day' WHERE kind = 'ingestion_allowance';

-- Something that is not Healthy: opened on the first non-healthy result, closed when it is healthy again.
-- key: 'item:<baseline item id>' or 'health:<connection id>'. One open issue per key.
CREATE TABLE issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  baseline_item_id UUID REFERENCES baseline_items(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  condition check_condition NOT NULL,
  evidence evidence_state NOT NULL,
  explanation TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX issues_one_open ON issues (key) WHERE closed_at IS NULL;
CREATE INDEX issues_recent_idx ON issues (closed_at DESC NULLS FIRST, opened_at DESC);
