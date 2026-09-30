-- ==========================================================
-- PROCESSING STAGE DEMO COMPONENT
-- ==========================================================

-- Create processing component
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT
  'PROCESSOR-01',
  'PROCESSOR',
  'PROCESSING'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'PROCESSOR-01'
);

-- Link processor to Managed Log Delivery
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
  ON c.name = 'PROCESSOR-01'
WHERE s.name = 'Managed Log Delivery'
ON CONFLICT DO NOTHING;

-- Map processor to mock integration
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
  'processor',
  'processor-01',
  'PROCESSOR-01'
FROM integrations i
JOIN managed_components c
  ON c.name = 'PROCESSOR-01'
WHERE i.name = 'Mock Integration'
ON CONFLICT (
  integration_id,
  external_resource_type,
  external_resource_id
) DO NOTHING;

-- Add processor to active service baseline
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
  ON c.name = 'PROCESSOR-01'
WHERE s.name = 'Managed Log Delivery'
  AND b.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1
    FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.component_id = c.id
      AND bi.item_type = 'COMPONENT_HEALTH'
  );

-- SIEM-01 depends on PROCESSOR-01
INSERT INTO component_dependencies (
  dependent_component_id,
  dependency_component_id,
  relationship_type,
  source_type
)
SELECT
  siem.id,
  processor.id,
  'DEPENDS_ON',
  'MOCK'
FROM managed_components siem
JOIN managed_components processor
  ON processor.name = 'PROCESSOR-01'
WHERE siem.name = 'SIEM-01'
  AND NOT EXISTS (
    SELECT 1
    FROM component_dependencies cd
    WHERE cd.dependent_component_id = siem.id
      AND cd.dependency_component_id = processor.id
      AND cd.effective_to IS NULL
  );

-- Healthy processing observation
INSERT INTO observations (
  integration_id,
  managed_component_id,
  metric_key,
  value_type,
  value_text,
  observed_at,
  received_at,
  provider_metadata
)
SELECT
  i.id,
  c.id,
  'operational_state',
  'TEXT',
  'UP',
  NOW(),
  NOW(),
  '{"source":"mock","scenario":"processing-stage"}'::jsonb
FROM integrations i
JOIN managed_components c
  ON c.name = 'PROCESSOR-01'
WHERE i.name = 'Mock Integration'
  AND NOT EXISTS (
    SELECT 1
    FROM observations o
    WHERE o.managed_component_id = c.id
      AND o.metric_key = 'operational_state'
      AND o.provider_metadata->>'scenario' = 'processing-stage'
  );
