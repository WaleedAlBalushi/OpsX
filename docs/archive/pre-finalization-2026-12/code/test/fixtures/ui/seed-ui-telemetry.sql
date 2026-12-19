-- TEST DATA ONLY (final improvements part 6): a wide host and log type matrix for Aster Finance (36 hosts, 24 log types,
-- every cell state), its host checks, and 26 hours of hourly results, so the matrix, the source pages, the history and
-- their printed documents can be checked at a realistic size. Safe to run again. Never load it into a real OpsX.
BEGIN;
CREATE TEMP TABLE p6_hosts AS
SELECT n, CASE
  WHEN n <= 6 THEN format('aster-dc%s.corp.aster-finance.example', lpad(n::text, 2, '0'))
  WHEN n <= 14 THEN format('pan-fw-%s-stockholm-dmz', lpad((n - 6)::text, 2, '0'))
  WHEN n <= 26 THEN format('lnx-payments-%s', lpad((n - 14)::text, 3, '0'))
  ELSE format('win-app-%s', lpad((n - 26)::text, 3, '0')) END AS host
FROM generate_series(1, 36) n;
CREATE TEMP TABLE p6_types AS
SELECT t.type, t.role, t.n FROM (VALUES
  ('WinEventLog:Security','security',1), ('WinEventLog:System','health',2), ('WinEventLog:Application','health',3),
  ('WinEventLog:Directory Service','security',4), ('XmlWinEventLog:Microsoft-Windows-Sysmon/Operational','security',5),
  ('WinEventLog:DNS Server','security',6), ('pan:traffic','security',7), ('pan:threat','security',8), ('pan:system','health',9),
  ('pan:config','security',10), ('pan:globalprotect','security',11), ('linux_secure','security',12), ('linux_audit','security',13),
  ('syslog','health',14), ('cron','health',15), ('nginx:plus:access','security',16), ('nginx:plus:error','health',17),
  ('postgres:csv:audit','security',18), ('java:gc','health',19), ('iis','security',20), ('MSSQL:audit','security',21),
  ('powershell:operational','security',22), ('defender:atp:alerts','security',23), ('crowdstrike:events:sensor','security',24)
) t(type, role, n);
CREATE TEMP TABLE p6_pairs AS
SELECT h.n AS hn, h.host, t.type, t.role, t.n AS tn, CASE WHEN t.n BETWEEN 7 AND 11 THEN 'network' WHEN t.n BETWEEN 12 AND 19 THEN 'linux' ELSE 'wineventlog' END AS idx
FROM p6_hosts h JOIN p6_types t ON
  (h.n <= 6 AND t.n IN (1,2,3,4,5,6,22,23,24)) OR (h.n BETWEEN 7 AND 14 AND t.n BETWEEN 7 AND 11) OR
  (h.n BETWEEN 15 AND 26 AND t.n BETWEEN 12 AND 19) OR (h.n > 26 AND t.n IN (1,2,3,5,20,21,22,23));

INSERT INTO discovered_facts (connection_id, kind, subject, value, source)
SELECT '5b000000-0000-4000-8000-0000000000a1', 'logtype_pattern', format('%s/%s|%s', idx, host, type),
  jsonb_build_object('pattern', CASE WHEN (hn + tn) % 11 = 0 THEN 'event_driven' WHEN (hn + tn) % 13 = 0 THEN 'learning' ELSE 'steady' END,
    'role', role, 'events24h', 900 + hn * 37, 'hostTypes', 5, 'provisional', false), 'part 6 fixture'
FROM p6_pairs ON CONFLICT DO NOTHING;
INSERT INTO discovered_facts (connection_id, kind, subject, value, source)
SELECT '5b000000-0000-4000-8000-0000000000a1', 'host_profile', host, jsonb_build_object(
  'os', jsonb_build_object('value', CASE WHEN n BETWEEN 7 AND 14 THEN 'PAN-OS' WHEN n BETWEEN 15 AND 26 THEN 'Ubuntu 24.04' ELSE 'Windows Server 2022' END, 'basis', CASE WHEN n % 4 = 0 THEN 'inferred' ELSE 'reported' END, 'evidence', 'fixture'),
  'version', NULL, 'ip', jsonb_build_object('value', format('10.20.%s.%s', n, 10), 'basis', 'reported', 'evidence', 'fixture'),
  'type', NULL, 'roles', '[]'::jsonb, 'indexes', '["wineventlog"]'::jsonb, 'types', '[]'::jsonb, 'firstSeen', now() - interval '40 days', 'lastSeen', now() - interval '2 minutes'), 'part 6 fixture'
FROM p6_hosts ON CONFLICT DO NOTHING;

INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, status, version, decided_at, log_role, log_pattern)
SELECT 'a5000000-0000-4000-8000-000000000001', 'telemetry', 'telemetry_logtype', format('%s/%s|%s', idx, host, type), 60, 'minutes', 'learned', 'part 6 fixture',
  (CASE WHEN (hn * tn) % 17 = 0 THEN 'proposed' ELSE 'approved' END)::baseline_status, 1, now() - interval '20 days', role, 'steady'
FROM p6_pairs WHERE (hn + tn) % 11 <> 0 AND (hn + tn) % 13 <> 0
ON CONFLICT DO NOTHING;
INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, status, version, decided_at)
SELECT DISTINCT 'a5000000-0000-4000-8000-000000000001'::uuid, 'telemetry'::assurance_area, 'telemetry_host', format('%s/%s', idx, host), 60, 'minutes', 'learned'::baseline_provenance, 'part 6 fixture', 'approved'::baseline_status, 1, now() - interval '20 days'
FROM p6_pairs ON CONFLICT DO NOTHING;

DELETE FROM assurance_results WHERE actual LIKE 'fixture: %';
CREATE TEMP TABLE p6_items AS
SELECT b.id, b.kind, b.subject, abs(hashtext(b.subject)) % 100 AS r FROM baseline_items b WHERE b.provenance_note = 'part 6 fixture' AND b.status = 'approved';
INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, detail, evaluated_at)
SELECT i.id, 'a5000000-0000-4000-8000-000000000001',
  (CASE WHEN i.r < 7 AND g <= i.r + 1 THEN 'broken' WHEN i.r BETWEEN 7 AND 11 AND g <= 2 THEN 'degraded' WHEN i.r BETWEEN 12 AND 16 AND g = 0 THEN 'unknown' WHEN i.r BETWEEN 20 AND 24 AND g BETWEEN 9 AND 12 THEN 'broken' ELSE 'healthy' END)::check_condition,
  (CASE WHEN i.r BETWEEN 12 AND 16 AND g = 0 THEN 'integration_failed' ELSE 'fresh' END)::evidence_state,
  'an event at least every 60 min',
  CASE WHEN i.r < 7 AND g <= i.r + 1 THEN format('fixture: last event %s h ago', i.r + 2 - g) WHEN i.r BETWEEN 12 AND 16 AND g = 0 THEN 'fixture: Splunk could not be read' ELSE 'fixture: last event 2 min ago' END,
  CASE WHEN i.r < 7 AND g <= i.r + 1 THEN 'Expected an event every 60 minutes and none arrived.' WHEN i.r BETWEEN 12 AND 16 AND g = 0 THEN 'OpsX could not read this Splunk, so the source is unknown, not stopped.' ELSE 'Events keep arriving inside the expected interval.' END,
  jsonb_build_object('silentMinutes', CASE WHEN i.r < 7 AND g <= i.r + 1 THEN (i.r + 2 - g) * 60 ELSE 2 END),
  now() - make_interval(hours => g, mins => 3)
FROM p6_items i CROSS JOIN generate_series(0, 25) g;
COMMIT;
