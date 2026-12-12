-- Final improvements part 1 (owner, 11 Dec): storage growth over time. One sample per repository per day of what OpsX
-- measured in S3 (all object versions, ListObjectVersions; recovery/backup.ts measureRepo). History starts with the
-- measurements that exist now; nothing is estimated backwards. No foreign key on purpose: a removed repository keeps
-- its history.
-- Rollback: DROP TABLE backup_storage_samples;
CREATE TABLE backup_storage_samples (
  day DATE NOT NULL,
  repo_id UUID NOT NULL,
  s3_bytes BIGINT NOT NULL,
  s3_objects BIGINT,
  measured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day, repo_id)
);
INSERT INTO backup_storage_samples (day, repo_id, s3_bytes, s3_objects, measured_at)
SELECT measured_at::date, id, s3_bytes, s3_objects, measured_at FROM backup_repos WHERE s3_bytes IS NOT NULL AND measured_at IS NOT NULL
ON CONFLICT DO NOTHING;
