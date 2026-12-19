-- OpsX Next · 0004 CloudTrail change detection (Phase 2c). Write management events per connection, kept 90 days
-- (they name people: actor ARN and source IP; user agent and request parameters are never stored). A write event on
-- a modelled resource asks its collector for a targeted re-read through aws_coverage.refresh_requested_at.

CREATE TABLE aws_cloudtrail_events (
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  event_id       text NOT NULL,
  region         text NOT NULL,
  event_time     timestamptz NOT NULL,
  event_name     text NOT NULL,
  event_source   text NOT NULL,
  actor          text,
  actor_type     text,
  source_ip      text,
  outcome        text NOT NULL CHECK (outcome IN ('success', 'failed')),
  error_code     text,
  resources      jsonb NOT NULL DEFAULT '[]'::jsonb,
  refreshed      text[] NOT NULL DEFAULT '{}',
  read_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, event_id)
);
CREATE INDEX aws_cloudtrail_events_time ON aws_cloudtrail_events (connection_id, event_time DESC);
CREATE INDEX aws_cloudtrail_events_resources ON aws_cloudtrail_events USING gin (resources jsonb_path_ops);

CREATE TABLE aws_trail_cursor (
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  region         text NOT NULL,
  checked_to     timestamptz NOT NULL,
  PRIMARY KEY (connection_id, region)
);

ALTER TABLE aws_coverage ADD COLUMN refresh_requested_at timestamptz;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['aws_cloudtrail_events', 'aws_trail_cursor'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO opsx_app', t);
  END LOOP;
END $$;
