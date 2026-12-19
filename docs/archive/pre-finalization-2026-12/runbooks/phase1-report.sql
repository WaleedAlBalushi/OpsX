-- OpsX Phase 1 report. Read-only: this session refuses every write. Prints no tokens, passwords or secrets.
-- How to run it: see docs/runbooks/validation-single-splunk.md, section 1.0.
SET default_transaction_read_only = on;
SET statement_timeout = '60s';
\pset pager off
\pset null '-'

\echo === 1. Connections ===
SELECT k.name, k.kind, COALESCE(c.name, '(no customer)') AS customer, k.status, k.use_tls,
  (k.tls_fingerprint IS NOT NULL) AS cert_pinned, k.last_test_at
FROM connections k LEFT JOIN customers c ON c.id = k.customer_id ORDER BY k.name;

\echo === 2. Doctor result per connection ===
SELECT k.name, jsonb_pretty(k.last_test_result::jsonb) AS doctor FROM connections k WHERE k.kind = 'splunk';

\echo === 3. Worker ===
SELECT worker_id, version, last_beat, now() - last_beat AS age FROM worker_heartbeat;
SELECT count(*) AS cycles_24h, count(*) FILTER (WHERE failed_jobs > 0) AS cycles_with_failures,
  round(avg(duration_ms)) AS avg_ms, max(duration_ms) AS max_ms
FROM worker_cycles WHERE started_at > now() - interval '24 hours';

\echo === 4. What discovery holds ===
SELECT kind, count(*) AS facts, min(first_seen)::date AS first_seen, max(observed_at) AS last_read
FROM discovered_facts GROUP BY kind ORDER BY kind;

\echo === 5. Baseline by kind and status ===
SELECT kind, status, provenance, count(*) FROM baseline_items GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

\echo === 6. Current monitoring state per kind ===
WITH latest AS (
  SELECT DISTINCT ON (baseline_item_id) baseline_item_id, condition, evidence, evaluated_at
  FROM assurance_results ORDER BY baseline_item_id, evaluated_at DESC
)
SELECT b.kind,
  CASE
    WHEN b.status = 'proposed' THEN '1 discovered, not approved'
    WHEN l.baseline_item_id IS NULL THEN '2 approved, no check result'
    WHEN l.evaluated_at < now() - interval '15 minutes' THEN '4 cannot evaluate: stale'
    WHEN l.condition = 'unknown' THEN '4 cannot evaluate: ' || l.evidence
    WHEN l.condition = 'healthy' THEN '5 reporting correctly'
    ELSE '3 configured, ' || l.condition
  END AS state,
  count(*)
FROM baseline_items b LEFT JOIN latest l ON l.baseline_item_id = b.id
WHERE b.status IN ('proposed', 'approved')
GROUP BY 1, 2 ORDER BY 1, 2;

\echo === 7. Approved with no check result ===
SELECT b.kind, b.subject, b.provenance, b.decided_at
FROM baseline_items b
WHERE b.status = 'approved' AND NOT EXISTS (SELECT 1 FROM assurance_results r WHERE r.baseline_item_id = b.id)
ORDER BY 1, 2 LIMIT 50;

\echo === 8. Log-type patterns: how many of each ===
SELECT f.value->>'pattern' AS pattern, f.value->>'role' AS role, count(*)
FROM discovered_facts f WHERE f.kind = 'logtype_pattern' GROUP BY 1, 2 ORDER BY 1, 2;

\echo === 9. Log types per host, candidates for the tests ===
SELECT f.subject, f.value->>'pattern' AS pattern, f.value->>'role' AS role,
  (f.value->>'events24h')::bigint AS events_24h, f.value->>'lastBucket' AS last_seen,
  f.value->>'why' AS why, COALESCE(b.status::text, 'no item') AS item
FROM discovered_facts f
JOIN connections k ON k.id = f.connection_id
LEFT JOIN baseline_items b ON b.kind = 'telemetry_logtype' AND b.subject = f.subject
  AND b.customer_id = k.customer_id AND b.status IN ('proposed', 'approved')
WHERE f.kind = 'logtype_pattern'
ORDER BY (f.value->>'events24h')::bigint DESC NULLS LAST LIMIT 60;

\echo === 10. Open issues ===
SELECT i.title, i.condition, i.evidence, i.opened_at, i.healthy_streak, left(i.explanation, 200) AS explanation
FROM issues i WHERE i.closed_at IS NULL ORDER BY i.opened_at LIMIT 40;

\echo === 11. Open situations ===
SELECT s.title, s.condition, s.root_level, s.opened_at,
  (SELECT count(*) FROM issues i WHERE i.situation_id = s.id) AS alarms
FROM situations s WHERE s.closed_at IS NULL AND s.merged_into IS NULL ORDER BY s.opened_at LIMIT 30;

\echo === 12. Noise: issues opened per item, last 7 days ===
SELECT COALESCE(b.kind, 'splunk health') AS kind, COALESCE(b.subject, i.key) AS subject, count(*) AS opened
FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
WHERE i.opened_at > now() - interval '7 days'
GROUP BY 1, 2 HAVING count(*) > 1 ORDER BY 3 DESC LIMIT 20;

\echo === 13. Issues per day, last 14 days ===
SELECT opened_at::date AS day, count(*) AS issues, count(DISTINCT situation_id) AS situations
FROM issues WHERE opened_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1;

\echo === 14. How issues closed, last 30 days ===
SELECT count(*) AS closed, count(*) FILTER (WHERE cause_side IS NOT NULL) AS cause_recorded,
  round(avg(extract(epoch FROM closed_at - opened_at) / 60)) AS avg_minutes_open,
  count(*) FILTER (WHERE closed_at - opened_at < interval '10 minutes') AS closed_under_10_min
FROM issues WHERE closed_at > now() - interval '30 days';

\echo === 15. Lab runs ===
SELECT scenario, started_at, finished_at, left(note, 100) AS note FROM lab_runs ORDER BY started_at DESC LIMIT 15;
