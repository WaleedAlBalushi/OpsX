-- Assurance KPIs. problem_started_at: when a reporting (silence) alarm opens, the source's last event — the start of
-- the problem, so time to detect is measured, not estimated. kpi_snapshots: each finished month's KPIs, frozen.
-- Rollback: DROP TABLE kpi_snapshots; ALTER TABLE issues DROP COLUMN problem_started_at;

ALTER TABLE issues ADD COLUMN problem_started_at TIMESTAMPTZ;

CREATE TABLE kpi_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  month DATE NOT NULL,
  -- NULL = all customers
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX kpi_snapshots_month_customer
  ON kpi_snapshots (month, COALESCE(customer_id, '00000000-0000-0000-0000-000000000000'::uuid));
