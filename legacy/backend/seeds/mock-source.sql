INSERT INTO customers (name)
VALUES ('Example Customer')
ON CONFLICT (name) DO NOTHING;

INSERT INTO environments (
  customer_id,
  name,
  classification
)
SELECT
  id,
  'Production',
  'PRODUCTION'
FROM customers
WHERE name = 'Example Customer'
ON CONFLICT (customer_id, name) DO NOTHING;

INSERT INTO managed_services (
  name,
  description
)
VALUES (
  'Managed Log Delivery',
  'Mock reference service'
)
ON CONFLICT (name) DO NOTHING;

INSERT INTO service_environments (
  service_id,
  environment_id
)
SELECT
  s.id,
  e.id
FROM managed_services s
JOIN environments e ON TRUE
JOIN customers c ON c.id = e.customer_id
WHERE s.name = 'Managed Log Delivery'
  AND c.name = 'Example Customer'
  AND e.name = 'Production'
ON CONFLICT DO NOTHING;

INSERT INTO managed_components (
  name,
  component_type,
  pipeline_stage
)
SELECT
  'SERVER-04',
  'HOST',
  'SOURCE'
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components
  WHERE name = 'SERVER-04'
    AND component_type = 'HOST'
    AND pipeline_stage = 'SOURCE'
);

INSERT INTO service_components (
  service_id,
  component_id,
  role
)
SELECT
  s.id,
  c.id,
  'LOG_SOURCE'
FROM managed_services s
JOIN managed_components c
  ON c.name = 'SERVER-04'
WHERE s.name = 'Managed Log Delivery'
ON CONFLICT DO NOTHING;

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
  'host',
  'server-04',
  'SERVER-04'
FROM integrations i
JOIN managed_components c
  ON c.name = 'SERVER-04'
WHERE i.name = 'Mock Integration'
LIMIT 1
ON CONFLICT (
  integration_id,
  external_resource_type,
  external_resource_id
)
DO UPDATE SET
  managed_component_id = EXCLUDED.managed_component_id,
  external_display_name = EXCLUDED.external_display_name;
