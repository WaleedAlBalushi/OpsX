-- TEST DATA ONLY (final improvements part 6): 75 days of AWS cost for the fixture account, so the cost page and its
-- report can be checked without a real billing connection. Safe to run again. Never load it into a real OpsX.
BEGIN;
INSERT INTO connections (id, name, kind, host, port) VALUES ('ab000000-0000-4000-8000-0000000000b1', 'AWS billing (fixture)', 'aws_billing', '', 443) ON CONFLICT DO NOTHING;
INSERT INTO aws_billing (id, connection_id, auth_mode, expected_account_id, account_id, last_refresh)
VALUES ('ab000000-0000-4000-8000-0000000000b2', 'ab000000-0000-4000-8000-0000000000b1', 'default_chain', '111122223333', '111122223333', now() - interval '2 hours') ON CONFLICT DO NOTHING;
UPDATE connections SET status = 'ok' WHERE id = 'ab000000-0000-4000-8000-0000000000b1';
DELETE FROM aws_cost_points WHERE billing_id = 'ab000000-0000-4000-8000-0000000000b2';
INSERT INTO aws_cost_points (billing_id, granularity, period, dimension, key, amount, unit, estimated)
SELECT 'ab000000-0000-4000-8000-0000000000b2', 'day', (now() AT TIME ZONE 'UTC')::date - d, dim, k, round((base * (1 + 0.25 * sin(d / 3.0)) + CASE WHEN d < 6 AND k LIKE 'Amazon Elastic%' THEN 3.2 ELSE 0 END)::numeric, 4), 'USD', d < 3
FROM generate_series(1, 75) d CROSS JOIN (VALUES
  ('service', 'Amazon Elastic Compute Cloud - Compute', 7.9), ('service', 'EC2 - Other', 3.1), ('service', 'Amazon Simple Storage Service', 1.2),
  ('service', 'AmazonCloudWatch', 0.7), ('service', 'AWS Cost Explorer', 0.1), ('region', 'eu-north-1', 11.4), ('region', 'eu-west-1', 1.6)) s(dim, k, base);
INSERT INTO aws_cost_points (billing_id, granularity, period, dimension, key, amount, unit, estimated)
SELECT 'ab000000-0000-4000-8000-0000000000b2', 'month', date_trunc('month', now() AT TIME ZONE 'UTC')::date - make_interval(months => m), dim, k, round((base * (1 - m * 0.04) * CASE WHEN m = 0 THEN extract(day FROM now())::numeric / 30 ELSE 1 END)::numeric, 4), 'USD', m = 0
FROM generate_series(0, 5) m CROSS JOIN (VALUES
  ('service', 'Amazon Elastic Compute Cloud - Compute', 240.0), ('service', 'EC2 - Other', 95.0), ('service', 'Amazon Simple Storage Service', 37.0),
  ('service', 'AmazonCloudWatch', 21.0), ('service', 'AWS Cost Explorer', 3.0), ('region', 'eu-north-1', 350.0), ('region', 'eu-west-1', 46.0),
  ('record_type', 'Usage', 396.0), ('record_type', 'Credit', -100.0), ('record_type', 'Tax', 22.0)) s(dim, k, base);
COMMIT;
