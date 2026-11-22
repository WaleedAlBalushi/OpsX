-- OpsX Next · 0005 Cost Intelligence (Phase 2c part 2). Billing is opt-in per AWS connection (off by default): only
-- then does the generated role policy include the billing read actions. Every amount is AWS's own number.

ALTER TABLE aws_connections
  ADD COLUMN billing_enabled       boolean NOT NULL DEFAULT false,
  -- Cost Explorer charges per request (each page counts): a hard daily cap, checked against the ledger.
  ADD COLUMN ce_requests_per_day   integer NOT NULL DEFAULT 10 CHECK (ce_requests_per_day BETWEEN 0 AND 100),
  ADD COLUMN billing_requested_at  timestamptz,
  ADD COLUMN billing_refreshed_at  timestamptz,
  ADD COLUMN billing_parts         jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Cost by day per service (before credits) and by month per record type, as AWS reported it.
CREATE TABLE aws_cost_points (
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  granularity    text NOT NULL CHECK (granularity IN ('day', 'month')),
  period         date NOT NULL,
  dimension      text NOT NULL CHECK (dimension IN ('service', 'record_type')),
  key            text NOT NULL,
  amount         numeric(18, 6) NOT NULL,
  unit           text NOT NULL,
  estimated      boolean NOT NULL DEFAULT false,  -- AWS's own flag: the period isn't final yet
  read_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, granularity, period, dimension, key)
);

-- AWS's forecast and budgets, as last read.
CREATE TABLE aws_billing_data (
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  part           text NOT NULL CHECK (part IN ('forecast', 'budgets')),
  data           jsonb NOT NULL,
  read_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, part)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['aws_cost_points', 'aws_billing_data'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO opsx_app', t);
  END LOOP;
END $$;
