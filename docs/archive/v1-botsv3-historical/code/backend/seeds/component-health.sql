-- Collector
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT
  'COLLECTOR-01',
  'COLLECTOR',
  'COLLECTOR'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'COLLECTOR-01'
);

-- VPN / transport
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT
  'VPN-01',
  'VPN',
  'TRANSPORT'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'VPN-01'
);

-- SIEM / Indexer
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT
  'SIEM-01',
  'SIEM',
  'SIEM'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'SIEM-01'
);

-- Link them to the service
INSERT INTO service_components (
  service_id,
  component_id,
  role
)
SELECT
  s.id,
  c.id,
  c.component_type
FROM managed_services s
JOIN managed_components c
  ON c.name IN ('COLLECTOR-01', 'VPN-01', 'SIEM-01')
WHERE s.name = 'Managed Log Delivery'
ON CONFLICT DO NOTHING;

-- External mappings
INSERT INTO external_resource_mappings (
  integration_id,
  managed_component_id,
  external_resource_type,
  external_resource_id,
  external_display_name
)
SELECT
  i.id,
  c.id,
  LOWER(c.component_type),
  LOWER(c.name),
  c.name
FROM integrations i
JOIN managed_components c
  ON c.name IN ('COLLECTOR-01', 'VPN-01', 'SIEM-01')
WHERE i.name = 'Mock Integration'
ON CONFLICT (
  integration_id,
  external_resource_type,
  external_resource_id
) DO NOTHING;

-- Baseline items
INSERT INTO baseline_items (
  baseline_id,
  item_type,
  component_id,
  metric_key,
  config
)
SELECT
  b.id,
  'COMPONENT_HEALTH',
  c.id,
  'operational_state',
  '{}'::jsonb
FROM service_baselines b
JOIN managed_services s
  ON s.id = b.service_id
JOIN managed_components c
  ON c.name IN ('COLLECTOR-01', 'VPN-01', 'SIEM-01')
WHERE s.name = 'Managed Log Delivery'
  AND b.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1
    FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.component_id = c.id
      AND bi.item_type = 'COMPONENT_HEALTH'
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
  'COMPONENT_OPERATIONAL_HEALTH',
  'COMPONENT_HEALTH',
  1,
  TRUE,
  '{}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;
