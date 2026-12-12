-- Phase 5 (Cloud Financial Intelligence): cost by customer allocation tag, and AWS credits as AWS reports them.
-- Additive only: widens two CHECK lists so the billing collector can store the new parts. Nothing is written to AWS.
-- Rollback (after deleting the new rows):
--   DELETE FROM aws_cost_points WHERE dimension = 'tag';
--   DELETE FROM aws_billing_data WHERE part = 'credits';
--   ALTER TABLE aws_cost_points DROP CONSTRAINT aws_cost_points_dimension_check;
--   ALTER TABLE aws_cost_points ADD CONSTRAINT aws_cost_points_dimension_check
--     CHECK (dimension IN ('service', 'region', 'account', 'record_type', 'usage_type'));
--   ALTER TABLE aws_billing_data DROP CONSTRAINT aws_billing_data_part_check;
--   ALTER TABLE aws_billing_data ADD CONSTRAINT aws_billing_data_part_check
--     CHECK (part IN ('forecast', 'budgets', 'anomalies', 'freetier', 'recommendations'));

-- 'tag': monthly cost grouped by linked account and the allocation tag key, as "<account> / <key>$<value>" (Cost
-- Explorer's own tag group format; an empty value means the cost had no such tag).
ALTER TABLE aws_cost_points DROP CONSTRAINT IF EXISTS aws_cost_points_dimension_check;
ALTER TABLE aws_cost_points
  ADD CONSTRAINT aws_cost_points_dimension_check
  CHECK (dimension IN ('service', 'region', 'account', 'record_type', 'usage_type', 'tag'));

-- 'credits': the account's credits from the AWS Billing API (GetCredits): initial, remaining, start, expiry, status.
ALTER TABLE aws_billing_data DROP CONSTRAINT IF EXISTS aws_billing_data_part_check;
ALTER TABLE aws_billing_data
  ADD CONSTRAINT aws_billing_data_part_check
  CHECK (part IN ('forecast', 'budgets', 'anomalies', 'freetier', 'recommendations', 'credits'));
