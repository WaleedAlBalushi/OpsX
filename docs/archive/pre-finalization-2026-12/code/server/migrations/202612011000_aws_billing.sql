-- AWS Account Intelligence B1: a separate, read-only billing connection (usually the payer / management account) and
-- the cost data AWS reports through it. Every amount is AWS's own number; OpsX only compares them, and says so.
-- The billing connection is its own kind, so it is never mistaken for an infrastructure connection.
ALTER TYPE connection_kind ADD VALUE IF NOT EXISTS 'aws_billing';

CREATE TABLE aws_billing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Connection row (kind 'aws_billing'): name, audit, and for assume_role the sealed role ARN and external ID.
  connection_id UUID NOT NULL UNIQUE REFERENCES connections(id) ON DELETE CASCADE,
  auth_mode TEXT NOT NULL CHECK (auth_mode IN ('default_chain', 'assume_role')),
  expected_account_id TEXT CHECK (expected_account_id ~ '^[0-9]{12}$'),
  account_id TEXT,
  identity TEXT,
  -- Cost Explorer charges per request, each page counted: a hard daily limit (owner decision 5: 20 for the lab).
  daily_request_cap INT NOT NULL DEFAULT 20 CHECK (daily_request_cap BETWEEN 0 AND 500),
  refresh_hours INT NOT NULL DEFAULT 12 CHECK (refresh_hours BETWEEN 6 AND 168),
  doctor JSONB,
  doctor_at TIMESTAMPTZ,
  last_refresh TIMESTAMPTZ,
  refresh_requested_at TIMESTAMPTZ,
  -- Last read of each part: { part: { at, state, error, requests } }.
  parts JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Cost Explorer requests made per UTC day (pages counted), checked before every request.
CREATE TABLE aws_billing_usage (
  billing_id UUID NOT NULL REFERENCES aws_billing(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  ce_requests INT NOT NULL DEFAULT 0,
  PRIMARY KEY (billing_id, day)
);

-- Cost by day (per service) and by month (per Region, linked account, record type), as AWS reported it.
CREATE TABLE aws_cost_points (
  billing_id UUID NOT NULL REFERENCES aws_billing(id) ON DELETE CASCADE,
  granularity TEXT NOT NULL CHECK (granularity IN ('day', 'month')),
  period DATE NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('service', 'region', 'account', 'record_type')),
  key TEXT NOT NULL,
  amount NUMERIC(18, 6) NOT NULL,
  unit TEXT NOT NULL,
  -- AWS's own flag: the period isn't final yet.
  estimated BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (billing_id, granularity, period, dimension, key)
);

-- Forecast, budgets, anomalies, Free Tier usage and optimization recommendations, as last read.
CREATE TABLE aws_billing_data (
  billing_id UUID NOT NULL REFERENCES aws_billing(id) ON DELETE CASCADE,
  part TEXT NOT NULL CHECK (part IN ('forecast', 'budgets', 'anomalies', 'freetier', 'recommendations')),
  data JSONB NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (billing_id, part)
);
