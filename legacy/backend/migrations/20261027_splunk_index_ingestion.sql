BEGIN;

INSERT INTO assurance_rules (
  rule_key, rule_type, version, enabled, config
)
VALUES (
  'SPLUNK_INDEX_INGESTION',
  'SPLUNK_INDEX_INGESTION',
  1, TRUE,
  '{"simulation":true,"measurement":"INDEX_EVENTS_15M"}'::jsonb
)
ON CONFLICT (rule_key, version) DO NOTHING;

DO $$
BEGIN
  IF (
    SELECT COUNT(*)
    FROM service_baselines
    WHERE status = 'ACTIVE'
      AND source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
  ) <> 3 THEN
    RAISE EXCEPTION
      'Expected three active customer Splunk baselines';
  END IF;
END $$;

INSERT INTO baseline_items (
  baseline_id, item_type, metric_key, required, config
)
SELECT
  b.id,
  'SPLUNK_INDEX_INGESTION',
  'splunk_index_event_count_15m',
  TRUE,
  jsonb_build_object(
    'integrationId', i.id::text,
    'index', i.config->>'index',
    'window_minutes', 15,
    'max_age_minutes', 20,
    'source', 'BOTSV3_LAB',
    'simulation', TRUE
  )
FROM service_baselines b
JOIN environments e ON e.id = b.environment_id
JOIN customers c ON c.id = e.customer_id
JOIN integrations i
  ON i.name = ('Splunk - ' || c.name || ' (Lab)')
  AND i.enabled = TRUE
  AND i.connector_key = 'splunk'
  AND i.config->>'index' =
    CASE c.name
      WHEN 'Aster Finance' THEN 'opsx_aster'
      WHEN 'Cedar Logistics' THEN 'opsx_cedar'
      WHEN 'Nova Retail' THEN 'opsx_nova'
    END
WHERE b.status = 'ACTIVE'
  AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
  AND NOT EXISTS (
    SELECT 1 FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.item_type = 'SPLUNK_INDEX_INGESTION'
  );

DO $$
BEGIN
  IF (
    SELECT COUNT(*)
    FROM baseline_items bi
    JOIN service_baselines b ON b.id = bi.baseline_id
    WHERE b.status = 'ACTIVE'
      AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
      AND bi.item_type = 'SPLUNK_INDEX_INGESTION'
  ) <> 3 THEN
    RAISE EXCEPTION
      'Expected one index-ingestion check per customer';
  END IF;
END $$;

COMMIT;
