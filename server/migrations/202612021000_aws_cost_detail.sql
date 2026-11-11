-- AWS cost detail (M2, plan §14 priority 4): cost types and usage quantities as Cost Explorer reports them, and usage
-- types per service. Read-only towards AWS; the same Cost Explorer requests, one more grouping per refresh.
ALTER TABLE aws_cost_points DROP CONSTRAINT IF EXISTS aws_cost_points_dimension_check;
ALTER TABLE aws_cost_points
  ADD CONSTRAINT aws_cost_points_dimension_check CHECK (dimension IN ('service', 'region', 'account', 'record_type', 'usage_type')),
  -- The same period in each cost type AWS returns: unblended, net unblended (after credits and discounts), amortized.
  ADD COLUMN costs JSONB,
  -- Usage quantity and its unit (hours, GB-month, requests…), for usage-type rows only.
  ADD COLUMN quantity NUMERIC(20, 6),
  ADD COLUMN quantity_unit TEXT;
