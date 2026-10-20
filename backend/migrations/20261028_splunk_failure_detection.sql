BEGIN;

WITH patterns (rule_key, phrase, priority, explanation) AS (
  VALUES
    ('LICENSE_VIOLATION', 'license violation', 10,
     'Splunk reported a license violation; verify license enforcement and ingestion impact.'),
    ('LICENSE_DAILY_LIMIT', 'daily indexing volume limit', 11,
     'Splunk reported an indexing-volume limit condition.'),
    ('INDEX_FAILED', 'failed to index', 12,
     'Splunk reported an indexing failure; investigate affected data.'),
    ('INDEX_QUEUE_FULL', 'indexing queue is full', 13,
     'Splunk reported queue pressure; investigate blocked ingestion.'),
    ('FORWARDING_PAUSED', 'TCP output processor has paused', 14,
     'Splunk reported paused forwarding; investigate delivery continuity.')
),
variants (external_code, suffix) AS (
  VALUES
    ('SPLUNK_INTERNAL_ERROR', 'ERROR'),
    ('SPLUNK_INTERNAL_WARNING', 'WARNING')
)
INSERT INTO operational_event_rules (
  rule_key, version, priority, match_config,
  classification, reason_template
)
SELECT
  'SPLUNK_OPERATION_' || p.rule_key || '_' || v.suffix,
  1,
  p.priority,
  jsonb_build_object(
    'external_code', v.external_code,
    'message_contains', p.phrase
  ),
  'WARNING',
  p.explanation
FROM patterns p
CROSS JOIN variants v
ON CONFLICT (rule_key, version) DO NOTHING;

-- Classify previously collected matching diagnostics.
-- Preserve explicitly ignored and critical events.
WITH matched AS (
  SELECT DISTINCT ON (e.id)
    e.id AS event_id,
    r.id AS rule_id,
    r.classification,
    r.reason_template
  FROM operational_events e
  JOIN operational_event_rules r
    ON r.enabled = TRUE
   AND r.rule_key LIKE 'SPLUNK_OPERATION_%'
   AND e.external_code = r.match_config->>'external_code'
   AND POSITION(
     LOWER(r.match_config->>'message_contains')
     IN LOWER(e.message)
   ) > 0
  WHERE e.event_type = 'SPLUNK_DIAGNOSTIC'
    AND e.observed_at >= NOW() - INTERVAL '24 hours'
    AND e.classification IN ('INFO', 'WARNING')
  ORDER BY e.id, r.priority, r.id
)
UPDATE operational_events e
SET
  classification = m.classification,
  matched_event_rule_id = m.rule_id,
  classification_reason = m.reason_template
FROM matched m
WHERE e.id = m.event_id;

COMMIT;
