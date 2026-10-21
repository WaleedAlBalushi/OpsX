INSERT INTO assurance_rules (
  rule_key, rule_type, version, enabled, config
)
VALUES (
  'CUSTOMER_LICENSE_USAGE',
  'CUSTOMER_LICENSE_USAGE',
  1,
  TRUE,
  '{"measurement":"SPLUNK_HOST_LICENSE_BYTES_TODAY","attribution":"PARTIAL_HOST_MAPPING"}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;
