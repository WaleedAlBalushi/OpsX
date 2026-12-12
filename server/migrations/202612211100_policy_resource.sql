-- An operation rule may name one resource (ADR-0023): the rule Add connection makes for a Splunk covers that Splunk only.
-- Empty = as before. Rollback: DELETE FROM operation_policies WHERE resource_id IS NOT NULL;
--   ALTER TABLE operation_policies DROP COLUMN resource_id;
ALTER TABLE operation_policies ADD COLUMN resource_id TEXT CHECK (length(resource_id) BETWEEN 1 AND 200);
