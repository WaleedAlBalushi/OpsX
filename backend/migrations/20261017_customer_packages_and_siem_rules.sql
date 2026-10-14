-- Lab-only ingestion expectations. Not production contracts.
INSERT INTO baseline_items (
  baseline_id, item_type, metric_key, required, config
)
SELECT
  b.id,
  'INGESTION_ESTIMATE',
  'splunk_raw_size_estimate_24h',
  TRUE,
  jsonb_build_object(
    'limit_gb_per_day', 0.02,
    'warning_percent', 80,
    'source', 'SIMULATION_LAB',
    'measurement', 'SPLUNK_RAW_SIZE_ESTIMATE_24H'
  )
FROM service_baselines b
JOIN environments e ON e.id = b.environment_id
JOIN customers c ON c.id = e.customer_id
WHERE c.name IN ('Aster Finance', 'Cedar Logistics', 'Nova Retail')
  AND b.status = 'ACTIVE'
  AND (b.effective_from IS NULL OR b.effective_from <= NOW())
  AND (b.effective_to IS NULL OR b.effective_to > NOW())
  AND NOT EXISTS (
    SELECT 1 FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.item_type = 'INGESTION_ESTIMATE'
  );

-- Detect log truncation specifically, without escalating all warnings.
INSERT INTO operational_event_rules (
  rule_key, version, priority, match_config,
  classification, reason_template
)
VALUES (
  'SPLUNK_LOG_TRUNCATION',
  1,
  25,
  '{
    "external_code": "SPLUNK_INTERNAL_WARNING",
    "message_contains": "Truncating line because limit"
  }'::jsonb,
  'WARNING',
  'Splunk truncated an incoming log line; investigate possible data loss.'
)
ON CONFLICT (rule_key, version) DO NOTHING;

-- Correct already collected truncation events.
UPDATE operational_events
SET
  classification = 'WARNING',
  matched_event_rule_id = (
    SELECT id FROM operational_event_rules
    WHERE rule_key = 'SPLUNK_LOG_TRUNCATION'
    AND version = 1
  ),
  classification_reason =
    'Splunk truncated an incoming log line; investigate possible data loss.'
WHERE event_type = 'SPLUNK_DIAGNOSTIC'
  AND external_code = 'SPLUNK_INTERNAL_WARNING'
  AND message ILIKE '%Truncating line because limit%';
