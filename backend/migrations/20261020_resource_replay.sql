CREATE UNIQUE INDEX IF NOT EXISTS uq_opsx_resource_replay_tick
ON observations (
  managed_component_id,
  metric_key,
  (provider_metadata->>'replayTick')
)
WHERE provider_metadata->>'source' = 'opsx_resource_replay';

INSERT INTO assurance_rules (
  rule_key, rule_type, version, enabled, config
)
VALUES (
  'LAB_RESOURCE_METRIC',
  'RESOURCE_HEALTH',
  1,
  TRUE,
  '{"simulation":true,"dataset":"BOTSv3"}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;
