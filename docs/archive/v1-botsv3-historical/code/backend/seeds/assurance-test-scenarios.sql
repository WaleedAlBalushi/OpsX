-- Create a stale source
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT 'SERVER-STALE', 'HOST', 'SOURCE'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'SERVER-STALE'
);

-- Create a source with no data
INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT 'SERVER-NODATA', 'HOST', 'SOURCE'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'SERVER-NODATA'
);

-- Link both sources to the managed service
INSERT INTO service_components (
  service_id,
  component_id,
  role
)
SELECT s.id, c.id, 'LOG_SOURCE'
FROM managed_services s
JOIN managed_components c
  ON c.name IN ('SERVER-STALE', 'SERVER-NODATA')
WHERE s.name = 'Managed Log Delivery'
ON CONFLICT DO NOTHING;

-- Add freshness expectations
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
  c.id,
  'last_event_at',
  '{"max_age_minutes": 15}'::jsonb
FROM service_baselines b
JOIN managed_services s
  ON s.id = b.service_id
JOIN managed_components c
  ON c.name IN ('SERVER-STALE', 'SERVER-NODATA')
WHERE s.name = 'Managed Log Delivery'
  AND b.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1
    FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.component_id = c.id
      AND bi.item_type = 'SOURCE_FRESHNESS'
  );

-- Guarantee SERVER-04 is Healthy
INSERT INTO observations (
  integration_id,
  managed_component_id,
  metric_key,
  value_type,
  value_timestamp,
  observed_at,
  received_at,
  provider_metadata
)
SELECT
  i.id,
  c.id,
  'last_event_at',
  'TIMESTAMP',
  NOW(),
  NOW(),
  NOW(),
  '{"scenario":"healthy"}'::jsonb
FROM integrations i
JOIN managed_components c
  ON c.name = 'SERVER-04'
WHERE i.name = 'Mock Integration'
LIMIT 1;

-- Make SERVER-STALE Critical
INSERT INTO observations (
  integration_id,
  managed_component_id,
  metric_key,
  value_type,
  value_timestamp,
  observed_at,
  received_at,
  provider_metadata
)
SELECT
  i.id,
  c.id,
  'last_event_at',
  'TIMESTAMP',
  NOW() - INTERVAL '30 minutes',
  NOW(),
  NOW(),
  '{"scenario":"stale"}'::jsonb
FROM integrations i
JOIN managed_components c
  ON c.name = 'SERVER-STALE'
WHERE i.name = 'Mock Integration'
LIMIT 1;

-- SERVER-NODATA intentionally gets NO observation.
