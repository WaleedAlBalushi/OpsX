-- AWS Stage 4a (docs/AWS_OPERATIONS_DESIGN.md): accounts, their customers, discovered EC2 / EBS resources and bounded
-- CloudWatch samples. Read-only evidence: discovered resources stay separate from what people record in topology.

CREATE TABLE aws_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The connection row holds the name, the audit trail and (for assume_role) the encrypted role ARN and external ID.
  connection_id UUID NOT NULL UNIQUE REFERENCES connections(id) ON DELETE CASCADE,
  expected_account_id TEXT CHECK (expected_account_id ~ '^[0-9]{12}$'),
  account_id TEXT,
  identity TEXT,
  auth_mode TEXT NOT NULL CHECK (auth_mode IN ('default_chain', 'assume_role')),
  regions TEXT[] NOT NULL CHECK (cardinality(regions) BETWEEN 1 AND 10),
  doctor JSONB,
  doctor_at TIMESTAMPTZ,
  -- The last inventory / status / metrics read per Region: { region: { at, ok, error } }. Lets pages say
  -- "AWS evidence unavailable" instead of showing old data as current.
  last_read JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Many-to-many: one account is not one customer.
CREATE TABLE aws_account_customers (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, customer_id)
);

CREATE TABLE aws_resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('ec2_instance', 'ebs_volume')),
  resource_id TEXT NOT NULL,
  name TEXT,
  state TEXT,
  tags JSONB NOT NULL DEFAULT '{}'::jsonb,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- EC2 status checks for instances (DescribeInstanceStatus), with the time they were read.
  status JSONB,
  status_at TIMESTAMPTZ,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set when a complete listing no longer contains it (terminated or deleted). Never guessed from a failed read.
  gone_at TIMESTAMPTZ,
  UNIQUE (account_id, region, type, resource_id)
);
CREATE INDEX aws_resources_type_idx ON aws_resources (type, account_id);

-- CloudWatch samples, 5-minute period, kept 14 days (charts only; checks come later in Stage 5).
CREATE TABLE aws_metrics (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (account_id, region, resource_id, metric, at)
);
CREATE INDEX aws_metrics_at_idx ON aws_metrics (at);
