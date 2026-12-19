-- AWS architecture diagram (A2): a person's saved positions per account and view. Only how things are drawn: what is
-- drawn always comes from discovery.
CREATE TABLE aws_topology_layouts (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  view TEXT NOT NULL CHECK (view ~ '^[a-z0-9:_.-]{1,120}$'),
  positions JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, view)
);
