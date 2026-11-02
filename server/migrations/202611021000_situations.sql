-- Situations: open issues that share one probable root cause, kept as one record with a stable id so Slack,
-- links and history refer to the same thing. The worker groups issues every cycle; engineers can split or merge.
-- Rollback: ALTER TABLE issues DROP COLUMN situation_id, DROP COLUMN situation_pinned; DROP TABLE situations;

CREATE TABLE situations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL customer = OpsX side (several Splunks unreadable at once) or a shared server.
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES connections(id) ON DELETE SET NULL,
  root_issue_id UUID,
  root_level TEXT,
  title TEXT NOT NULL,
  condition check_condition NOT NULL,
  -- Causal chain, affected sources, impact, ruled-out causes, correlated changes (rebuilt every cycle).
  analysis JSONB NOT NULL DEFAULT '{}',
  opened_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  merged_into UUID REFERENCES situations(id) ON DELETE SET NULL,
  -- What Slack was last told, so it hears again only when the situation gets worse.
  notified_at TIMESTAMPTZ,
  notified_level TEXT,
  notified_condition TEXT
);
CREATE INDEX situations_open_idx ON situations (closed_at DESC NULLS FIRST, opened_at DESC);

ALTER TABLE issues ADD COLUMN situation_id UUID REFERENCES situations(id) ON DELETE SET NULL;
-- Set by a person (split or merge): the worker never moves this issue to another situation.
ALTER TABLE issues ADD COLUMN situation_pinned BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX issues_situation_idx ON issues (situation_id);
