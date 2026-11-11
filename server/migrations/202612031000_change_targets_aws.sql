-- AWS Account Intelligence Stage D: any AWS resource OpsX discovered can be a Change Management target
-- (ref = aws_resources.id; name and state are snapshotted when picked, like every target).
-- Rollback: DELETE FROM change_targets WHERE kind = 'aws_resource'; then restore the previous kind list.
ALTER TABLE change_targets DROP CONSTRAINT change_targets_kind_check;
ALTER TABLE change_targets ADD CONSTRAINT change_targets_kind_check
  CHECK (kind IN ('customer', 'splunk_environment', 'host', 'index', 'aws_instance', 'aws_resource', 'server', 'service'));
