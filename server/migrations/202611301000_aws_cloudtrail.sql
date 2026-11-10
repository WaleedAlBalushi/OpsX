-- AWS Account Intelligence A3: CloudTrail write events (management events, read with cloudtrail:LookupEvents), kept 90
-- days. Only what an investigation needs: actor, action, resource, time, outcome and source IP (shown to admins and
-- SOC leads only). No user agent, request parameters or response elements are stored.
CREATE TABLE aws_cloudtrail_events (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  region TEXT NOT NULL,
  event_time TIMESTAMPTZ NOT NULL,
  event_name TEXT NOT NULL,
  event_source TEXT NOT NULL,
  actor TEXT,
  actor_type TEXT,
  source_ip TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failed')),
  error_code TEXT,
  resources JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- OpsX collectors this event asked to re-read (empty: a service OpsX doesn't model yet).
  refreshed TEXT[] NOT NULL DEFAULT '{}',
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, event_id)
);
CREATE INDEX aws_cloudtrail_events_time_idx ON aws_cloudtrail_events (account_id, event_time DESC);
CREATE INDEX aws_cloudtrail_events_res_idx ON aws_cloudtrail_events USING gin (resources jsonb_path_ops);

-- How far each Region's event history has been read.
CREATE TABLE aws_trail_cursor (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  checked_to TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (account_id, region)
);
