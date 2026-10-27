-- Allow customer-level issues without inventing a service or environment.
ALTER TABLE customer_issues
  ALTER COLUMN environment_id DROP NOT NULL,
  ALTER COLUMN service_id DROP NOT NULL;

-- Preserve the required scope for existing service-level issues.
ALTER TABLE customer_issues
  ADD CONSTRAINT customer_issues_scope_consistency
  CHECK (
    (
      check_type = 'CUSTOMER_LICENSE_USAGE'
      AND environment_id IS NULL
      AND service_id IS NULL
      AND component_id IS NULL
    )
    OR
    (
      check_type <> 'CUSTOMER_LICENSE_USAGE'
      AND environment_id IS NOT NULL
      AND service_id IS NOT NULL
    )
  );
