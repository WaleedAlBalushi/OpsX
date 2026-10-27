-- Expected ingestion/package limit
INSERT INTO baseline_items (
  baseline_id,
  item_type,
  metric_key,
  config
)
SELECT
  b.id,
  'INGESTION_USAGE',
  'ingestion_gb_per_day',
  '{"limit_gb_per_day":20,"warning_percent":80}'::jsonb
FROM service_baselines b
JOIN managed_services s
  ON s.id = b.service_id
WHERE s.name = 'Managed Log Delivery'
  AND b.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1
    FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.item_type = 'INGESTION_USAGE'
      AND bi.metric_key = 'ingestion_gb_per_day'
  );

-- Assurance rule
INSERT INTO assurance_rules (
  rule_key,
  rule_type,
  version,
  enabled,
  config
)
VALUES (
  'INGESTION_LIMIT',
  'INGESTION_USAGE',
  1,
  TRUE,
  '{}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;

-- Mock actual usage: 18 GB/day
INSERT INTO observations (
  integration_id,
  environment_id,
  service_id,
  metric_key,
  value_type,
  value_number,
  unit,
  observed_at,
  received_at,
  provider_metadata
)
SELECT
  i.id,
  b.environment_id,
  b.service_id,
  'ingestion_gb_per_day',
  'NUMBER',
  18,
  'GB/day',
  NOW(),
  NOW(),
  '{"source":"mock","scenario":"ingestion-warning"}'::jsonb
FROM integrations i
JOIN service_baselines b
  ON b.status = 'ACTIVE'
JOIN managed_services s
  ON s.id = b.service_id
WHERE i.name = 'Mock Integration'
  AND s.name = 'Managed Log Delivery'
  AND NOT EXISTS (
    SELECT 1
    FROM observations o
    WHERE o.service_id = b.service_id
      AND o.metric_key = 'ingestion_gb_per_day'
      AND o.provider_metadata->>'scenario' = 'ingestion-warning'
  );
