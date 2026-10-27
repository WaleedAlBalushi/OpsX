INSERT INTO operational_event_rules (
  rule_key,
  version,
  priority,
  match_config,
  classification,
  reason_template
)
VALUES
(
  'IGNORE_KNOWN_NOISE',
  1,
  10,
  '{"external_code":"KNOWN_NOISE"}'::jsonb,
  'IGNORE',
  'Known operational noise.'
),
(
  'CRITICAL_INDEXING_FAILURE',
  1,
  20,
  '{"external_code":"INDEXING_FAILURE"}'::jsonb,
  'CRITICAL',
  'Indexer processing failure requires attention.'
)
ON CONFLICT (rule_key, version) DO NOTHING;
