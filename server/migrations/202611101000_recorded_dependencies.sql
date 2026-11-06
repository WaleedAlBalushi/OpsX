-- Recorded dependencies (2026-11-06): parts of a customer's log path that Splunk can't see, such as a collector or a
-- VPN. A person records them once, so the topology can show them. OpsX has no evidence of their health.
-- Rollback: DROP TABLE recorded_dependencies;
CREATE TABLE recorded_dependencies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('collector', 'vpn', 'network', 'other')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  note TEXT CHECK (length(note) <= 500),
  position INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX recorded_dependencies_customer_idx ON recorded_dependencies (customer_id, position);
