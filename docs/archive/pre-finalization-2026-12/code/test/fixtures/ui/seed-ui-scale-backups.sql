-- UI fixtures, many customers (TEST DATA ONLY, throwaway stack, after test/fixtures/scale/seed-scale.sql): one S3 repository
-- and two backups for each scale customer's first server, so Recovery › Storage can be checked with dozens of groups.
BEGIN;
INSERT INTO recovery_stores (name, kind, builtin) VALUES ('S3 (opsx-backups-fixture-eun1)', 's3', 's3') ON CONFLICT DO NOTHING;
INSERT INTO backup_repos (server_id, app_key, customer_id, app_slug, bucket, region, password_sealed, initialized_at, stored_bytes, s3_bytes, s3_objects, measured_at)
SELECT s.id, 'system:settings', s.customer_id, 'sc-' || left(s.id::text, 8), 'opsx-backups-fixture-eun1', 'eu-north-1', 'fixture-not-a-real-password', now() - interval '20 days',
  (200 + abs(hashtext(s.name)) % 4000) * 1000000::bigint, (230 + abs(hashtext(s.name)) % 4600) * 1000000::bigint, 300, now() - interval '5 hours'
FROM servers s JOIN customers c ON c.id = s.customer_id
WHERE c.code LIKE 'scale-%' AND s.name LIKE '%-srv-1' AND s.deleted_at IS NULL
ON CONFLICT DO NOTHING;
INSERT INTO recovery_packages (id, server_id, server_name, store_id, name, state, bytes, files, index, index_sha256, components, created_at, integrity_at, integrity_ok, repo_id, data_added, duration_seconds, backup_type, target_key)
SELECT gen_random_uuid(), r.server_id, s.name, (SELECT id FROM recovery_stores WHERE builtin = 's3'), 'opsx-recovery-scale-' || left(r.id::text, 8) || '-' || k, 'complete', r.stored_bytes, 400, '{}', 'fixture',
  '[{"name":"System settings","adapter":"files","bytes":1,"complete":true}]'::jsonb, now() - (k * 24 + 6) * interval '1 hour', now() - (k * 24 + 5) * interval '1 hour',
  CASE WHEN abs(hashtext(s.name)) % 9 = 0 AND k = 0 THEN false ELSE true END, r.id, 20000000, 200, 'complete', r.app_key
FROM backup_repos r JOIN servers s ON s.id = r.server_id CROSS JOIN generate_series(0, 1) k
WHERE r.app_slug LIKE 'sc-%'
ON CONFLICT DO NOTHING;
COMMIT;
