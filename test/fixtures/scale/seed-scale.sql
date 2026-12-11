-- Scale fixture (final improvements part 2): N customers with Splunk connections, hosts, log types, check results,
-- host profiles, servers and file access, to look at the global overviews and the customer workspaces at 20, 50 and
-- 100 customers. THROWAWAY STACKS ONLY (deploy/test-scale.sh): never load it into a real OpsX. Every name ends in
-- .invalid or starts with "Scale", so it can't be mistaken for real data. Usage: psql -v n=100 -f seed-scale.sql
\set ON_ERROR_STOP on
BEGIN;
-- Customers: every 7th onboarding (no alerts), the rest live.
INSERT INTO customers (name, code, status)
SELECT CASE WHEN i % 11 = 0 THEN format('Scale Customer %s with a deliberately long organisation name, Holdings', lpad(i::text, 3, '0'))
            ELSE format('Scale Customer %s', lpad(i::text, 3, '0')) END,
       format('scale-%s', lpad(i::text, 3, '0')),
       (CASE WHEN i % 7 = 0 THEN 'onboarding' ELSE 'live' END)::customer_status
FROM generate_series(1, :n) i;

-- One Splunk per customer (unreachable on purpose: .invalid).
INSERT INTO connections (name, kind, host, port, customer_id)
SELECT format('scale-splunk-%s', substring(c.code from 7)), 'splunk', format('scale-splunk-%s.invalid', substring(c.code from 7)), 8089, c.id
FROM customers c WHERE c.code LIKE 'scale-%';

-- Hosts: 6 to 40 per customer, some with very long names. Approved host checks.
CREATE TEMP TABLE scale_hosts AS
SELECT c.id AS customer_id, k.id AS connection_id, substring(c.code from 7)::int AS ci, h,
       CASE WHEN h % 13 = 0 THEN format('very-long-hostname-for-the-domain-controller-in-the-primary-site-%s.corp.example.invalid', h)
            WHEN h % 3 = 0 THEN format('WIN-SRV-%s', lpad(h::text, 3, '0'))
            ELSE format('lnx-app-%s.scale.invalid', lpad(h::text, 3, '0')) END AS host
FROM customers c JOIN connections k ON k.customer_id = c.id AND k.kind = 'splunk'
CROSS JOIN LATERAL generate_series(1, 6 + (substring(c.code from 7)::int * 7) % 35) h
WHERE c.code LIKE 'scale-%';

INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, status, version, decided_at)
SELECT customer_id, 'telemetry', 'telemetry_host', format('main/%s', host), 60, 'minutes', 'learned', 'scale fixture', 'approved', 1, NOW() - interval '10 days'
FROM scale_hosts;

-- Log types: 2 to 6 per host from a realistic list (long names included).
CREATE TEMP TABLE scale_types AS
SELECT s.*, t.type, t.role
FROM scale_hosts s
CROSS JOIN LATERAL (
  SELECT * FROM (VALUES
    ('WinEventLog:Security', 'security'), ('WinEventLog:System', 'health'),
    ('WinEventLog:Microsoft-Windows-Sysmon/Operational', 'security'), ('linux_secure', 'security'),
    ('syslog', 'health'), ('pan:traffic', 'security'), ('aws:cloudtrail', 'security'),
    ('XmlWinEventLog:Microsoft-Windows-PowerShell/Operational', 'security')) v(type, role)
  WHERE (s.host LIKE 'WIN-%' OR s.host LIKE 'very-long%') = (v.type ILIKE '%win%')
  LIMIT 2 + (s.h % 5)
) t;

INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, status, version, decided_at, log_role, log_pattern)
SELECT customer_id, 'telemetry', 'telemetry_logtype', format('main/%s|%s', host, type), 60, 'minutes', 'learned', 'scale fixture',
       (CASE WHEN h % 17 = 0 THEN 'proposed' ELSE 'approved' END)::baseline_status, 1, NOW() - interval '10 days', role, 'steady'
FROM scale_types;

INSERT INTO discovered_facts (connection_id, kind, subject, value, source)
SELECT connection_id, 'logtype_pattern', format('main/%s|%s', host, type),
       jsonb_build_object('pattern', 'steady', 'role', role, 'events24h', 1000 + h * 37, 'hostTypes', 3, 'provisional', false), 'scale fixture'
FROM scale_types;

INSERT INTO discovered_facts (connection_id, kind, subject, value, source)
SELECT connection_id, 'host_profile', host,
       jsonb_build_object('os', jsonb_build_object('value', CASE WHEN host LIKE 'lnx-%' THEN 'Linux' ELSE 'Windows Server 2022' END, 'basis', CASE WHEN h % 4 = 0 THEN 'inferred' ELSE 'reported' END, 'evidence', 'scale fixture'),
                          'version', NULL, 'ip', jsonb_build_object('value', format('10.%s.%s.%s', ci % 250, h % 250, 10), 'basis', 'reported', 'evidence', 'scale fixture'),
                          'type', NULL, 'roles', '[]'::jsonb, 'indexes', '["main"]'::jsonb, 'types', '[]'::jsonb, 'firstSeen', NOW() - interval '30 days', 'lastSeen', NOW() - interval '2 minutes'), 'scale fixture'
FROM scale_hosts;

-- Latest results: most healthy; every 5th customer misses hosts and log types; every 9th has stale (can't evaluate).
INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, evaluated_at)
SELECT b.id, b.customer_id,
  (CASE WHEN (c.ci % 5 = 0 AND (b.id::text < '3')) THEN 'broken'
        WHEN (c.ci % 6 = 0 AND (b.id::text < '2')) THEN 'degraded'
        ELSE 'healthy' END)::check_condition,
  'fresh', 'within 60 min', 'scale fixture', 'Scale fixture result.',
  CASE WHEN c.ci % 9 = 0 AND b.id::text < '4' THEN NOW() - interval '6 hours' ELSE NOW() - interval '3 minutes' END
FROM baseline_items b JOIN (SELECT id, substring(code from 7)::int AS ci FROM customers WHERE code LIKE 'scale-%') c ON c.id = b.customer_id
WHERE b.status = 'approved' AND b.kind IN ('telemetry_host', 'telemetry_logtype');

-- History for the first three customers: hourly results over 24 h with repeated interruptions on a few sources.
INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, evaluated_at)
SELECT b.id, b.customer_id,
  (CASE WHEN b.id::text < '4' AND (g % 6 IN (1, 2)) THEN 'broken' WHEN b.id::text < '5' AND g % 8 = 3 THEN 'unknown' ELSE 'healthy' END)::check_condition,
  'fresh', 'within 60 min', 'scale fixture', 'Scale fixture result.', NOW() - make_interval(hours => g)
FROM baseline_items b JOIN customers c ON c.id = b.customer_id
CROSS JOIN generate_series(1, 24) g
WHERE c.code IN ('scale-001', 'scale-002', 'scale-003') AND b.status = 'approved' AND b.kind IN ('telemetry_host', 'telemetry_logtype');

-- Servers: 3 per customer (every 4th with file access), plus 12 shared. One SSM connection reads files; no command route.
INSERT INTO connections (name, kind, host, port, customer_id) VALUES ('Scale SSM files', 'aws_ssm', '', 443, NULL);
INSERT INTO servers (name, os, customer_id, environment, tags, source)
SELECT format('%s-srv-%s', substring(c.code from 7), s), CASE WHEN s = 2 THEN 'windows' ELSE 'linux' END, c.id, CASE WHEN s = 1 THEN 'production' ELSE '' END, '{}'::jsonb, 'manual'
FROM customers c CROSS JOIN generate_series(1, 3) s WHERE c.code LIKE 'scale-%';
INSERT INTO servers (name, os, customer_id, environment, tags, source)
SELECT format('shared-collector-%s.scale.invalid', s), 'linux', NULL, 'production', '{}'::jsonb, 'manual' FROM generate_series(1, 12) s;
INSERT INTO server_file_access (server_id, connection_id, view_roles, enabled, updated_by)
SELECT s.id, (SELECT id FROM connections WHERE name = 'Scale SSM files'), '{admin,soc_lead,engineer}', true, (SELECT id FROM users ORDER BY created_at LIMIT 1)
FROM servers s WHERE (s.name LIKE 'shared-collector-%' OR right(s.name, 1) = '1') AND s.deleted_at IS NULL;
COMMIT;
SELECT (SELECT count(*) FROM customers WHERE code LIKE 'scale-%') AS customers,
       (SELECT count(*) FROM baseline_items WHERE provenance_note = 'scale fixture') AS checks,
       (SELECT count(*) FROM assurance_results WHERE actual = 'scale fixture') AS results,
       (SELECT count(*) FROM servers) AS servers;
