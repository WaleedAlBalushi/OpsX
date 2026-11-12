-- Resource ↔ customer by AWS tag (plan §10): an admin approves each rule; a resource whose tag key has that value
-- belongs to the customer. An account-wide customer assignment still applies when no rule matches. Rules never write
-- anything to AWS; they only decide which OpsX customer a discovered resource is shown and reported under.
CREATE TABLE aws_customer_tag_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL: applies to every registered AWS account.
  account_id UUID REFERENCES aws_accounts(id) ON DELETE CASCADE,
  tag_key TEXT NOT NULL CHECK (length(tag_key) BETWEEN 1 AND 128),
  tag_value TEXT NOT NULL CHECK (length(tag_value) BETWEEN 0 AND 256),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX aws_customer_tag_rules_unique
  ON aws_customer_tag_rules (COALESCE(account_id, '00000000-0000-0000-0000-000000000000'::uuid), tag_key, tag_value);
