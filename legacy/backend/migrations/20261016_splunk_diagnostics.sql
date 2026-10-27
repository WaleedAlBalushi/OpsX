
CREATE UNIQUE INDEX IF NOT EXISTS
  uq_splunk_diagnostic_event_identity
ON operational_events (
  integration_id,
  (metadata->>'eventId')
)
WHERE event_type = 'SPLUNK_DIAGNOSTIC'
  AND metadata ? 'eventId';

INSERT INTO operational_event_rules (
  rule_key, version, priority, match_config,
  classification, reason_template
)
VALUES
(
  'SPLUNK_INTERNAL_ERROR',
  1, 40,
  '{"external_code":"SPLUNK_INTERNAL_ERROR"}'::jsonb,
  'WARNING',
  'Observed a Splunk internal error. Review evidence before confirming impact.'
),
(
  'SPLUNK_INTERNAL_WARNING',
  1, 50,
  '{"external_code":"SPLUNK_INTERNAL_WARNING"}'::jsonb,
  'INFO',
  'Observed a Splunk internal warning; not a confirmed service failure.'
)
ON CONFLICT (rule_key, version) DO NOTHING;
