INSERT INTO service_baselines (
  environment_id,
  service_id,
  version,
  status,
  source_type
)
SELECT
  e.id,
  s.id,
  1,
  'ACTIVE',
  'MOCK'
FROM environments e
JOIN customers c ON c.id = e.customer_id
JOIN managed_services s ON s.name = 'Managed Log Delivery'
WHERE c.name = 'Example Customer'
  AND e.name = 'Production'
AND NOT EXISTS (
  SELECT 1
  FROM service_baselines b
  WHERE b.environment_id = e.id
    AND b.service_id = s.id
    AND b.version = 1
);

INSERT INTO baseline_items (
  baseline_id,
  item_type,
  component_id,
  metric_key,
  config
)
SELECT
  b.id,
  'SOURCE_FRESHNESS',
  mc.id,
  'last_event_at',
  '{"max_age_minutes": 15}'::jsonb
FROM service_baselines b
JOIN managed_services s ON s.id = b.service_id
JOIN managed_components mc ON mc.name = 'SERVER-04'
WHERE s.name = 'Managed Log Delivery'
  AND b.version = 1
AND NOT EXISTS (
  SELECT 1
  FROM baseline_items bi
  WHERE bi.baseline_id = b.id
    AND bi.component_id = mc.id
    AND bi.item_type = 'SOURCE_FRESHNESS'
);

INSERT INTO assurance_rules (
  rule_key,
  rule_type,
  version,
  enabled,
  config
)
VALUES (
  'SOURCE_NOT_REPORTING',
  'SOURCE_FRESHNESS',
  1,
  TRUE,
  '{}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;
