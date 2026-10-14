INSERT INTO assurance_rules (
  rule_key, rule_type, version, enabled, config
)
VALUES (
  'SPLUNK_RAW_INGESTION_ESTIMATE',
  'INGESTION_ESTIMATE',
  1,
  TRUE,
  '{"measurement":"SPLUNK_RAW_SIZE_ESTIMATE_24H","simulation":true}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;
