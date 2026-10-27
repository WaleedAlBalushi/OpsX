CREATE TABLE IF NOT EXISTS customer_issues (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope_key TEXT NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES customers(id),
  environment_id UUID NOT NULL REFERENCES environments(id),
  service_id UUID NOT NULL REFERENCES managed_services(id),
  component_id UUID REFERENCES managed_components(id),
  check_type TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('OPEN', 'RESOLVED')),
  severity TEXT NOT NULL CHECK (severity IN ('WARNING', 'CRITICAL')),
  confidence TEXT NOT NULL,
  reason TEXT NOT NULL,
  episode INTEGER NOT NULL DEFAULT 1,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS customer_issue_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id BIGINT NOT NULL REFERENCES customer_issues(id),
  episode INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  previous_state TEXT,
  new_state TEXT,
  previous_severity TEXT,
  new_severity TEXT,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_issues_state
ON customer_issues(state, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_issue_events
ON customer_issue_events(issue_id, created_at DESC);
