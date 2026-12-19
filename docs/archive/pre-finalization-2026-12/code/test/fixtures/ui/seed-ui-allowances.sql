-- TEST DATA ONLY (final improvements part 5). Approved customer allowances with 20 days of measured usage, so the
-- Ingestion & licence summary across customers shows consumption, allowance, forecast and status. Aster is close to its
-- limit, Cedar is over it, and twelve customers with a Splunk have usual days (present after deploy/test-scale.sh).
-- Run on a throwaway stack only, after seed-ui.sql. Safe to run again: today's reading is refreshed.
BEGIN;
CREATE TEMP TABLE a AS
SELECT c.id AS cid, c.name, c.timezone,
  CASE c.name WHEN 'Aster Finance' THEN 20480 WHEN 'Cedar Logistics' THEN 10240 ELSE 5120 END::numeric AS allowed,
  CASE c.name WHEN 'Aster Finance' THEN 0.96 WHEN 'Cedar Logistics' THEN 1.3 ELSE 0.45 + 0.03 * (row_number() OVER (ORDER BY c.name) % 12) END::numeric AS pace
FROM customers c
WHERE c.name IN ('Aster Finance', 'Cedar Logistics')
   OR c.id IN (SELECT customer_id FROM connections WHERE kind = 'splunk' AND name LIKE 'scale-splunk-%' ORDER BY name LIMIT 12);
INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, status, decided_at)
SELECT cid, 'service', 'customer_allowance', 'customer', allowed, 'MiB/day', 'manual', 'Fixture contract', 'approved', now() FROM a
ON CONFLICT DO NOTHING;
DELETE FROM assurance_results r USING baseline_items b WHERE r.baseline_item_id = b.id AND b.kind = 'customer_allowance' AND b.provenance_note = 'Fixture contract';
INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, detail, evaluated_at)
SELECT b.id, a.cid,
  (CASE WHEN used > a.allowed THEN 'broken' WHEN used > a.allowed * 0.8 THEN 'degraded' ELSE 'healthy' END)::check_condition, 'fresh',
  a.allowed || ' MiB/day', round(used) || ' MiB', 'Used ' || round(used) || ' of ' || a.allowed || ' MiB (fixture).', jsonb_build_object('usedMib', round(used), 'approvedMib', a.allowed), at
FROM a JOIN baseline_items b ON b.customer_id = a.cid AND b.kind = 'customer_allowance' AND b.provenance_note = 'Fixture contract'
CROSS JOIN generate_series(0, 20) d
CROSS JOIN LATERAL (SELECT CASE WHEN d = 0 THEN now() ELSE (date_trunc('day', now() AT TIME ZONE a.timezone) - make_interval(days => d) + interval '23 hours') AT TIME ZONE a.timezone END AS at) t
CROSS JOIN LATERAL (SELECT a.allowed * a.pace * (0.9 + 0.02 * (d * 7 % 11))
  * CASE WHEN d = 0 THEN extract(epoch FROM (now() AT TIME ZONE a.timezone) - date_trunc('day', now() AT TIME ZONE a.timezone)) / 86400 ELSE 1 END AS used) u;
COMMIT;
