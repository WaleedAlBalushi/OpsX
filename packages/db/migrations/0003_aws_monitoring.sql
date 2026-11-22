-- OpsX Next · 0003 AWS monitoring (Phase 2b): CloudWatch metric points for EC2 instances, kept 14 days.
-- Status checks are stored on the instance row itself (aws_resources.status / status_at).

CREATE TABLE aws_metrics (
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  region         text NOT NULL,
  resource_id    text NOT NULL,
  metric         text NOT NULL CHECK (metric IN ('cpu', 'net_in', 'net_out', 'status_failed')),
  at             timestamptz NOT NULL,
  value          double precision NOT NULL,
  read_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, resource_id, metric, at)
);
CREATE INDEX aws_metrics_recent ON aws_metrics (connection_id, at);

ALTER TABLE aws_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE aws_metrics FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON aws_metrics USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()));
GRANT SELECT, INSERT, UPDATE, DELETE ON aws_metrics TO opsx_app;
