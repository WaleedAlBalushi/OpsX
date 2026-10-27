INSERT INTO integrations (
  name,
  provider_key,
  connector_key,
  enabled,
  config
)
VALUES (
  'Mock Integration',
  'mock',
  'mock',
  TRUE,
  '{}'::jsonb
)
ON CONFLICT (name) DO UPDATE SET
  provider_key = EXCLUDED.provider_key,
  connector_key = EXCLUDED.connector_key,
  enabled = TRUE;
