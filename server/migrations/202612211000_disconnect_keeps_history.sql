-- Disconnecting an AWS account keeps the operations and restore tests that were run on it (ADR-0022). Before, both were
-- deleted with the account. No row is changed here.
-- Rollback (only while no row has an empty account_ref):
--   ALTER TABLE operations DROP CONSTRAINT operations_target_account, DROP CONSTRAINT operations_account_ref_fkey;
--   ALTER TABLE operations ADD CONSTRAINT operations_account_ref_fkey FOREIGN KEY (account_ref) REFERENCES aws_accounts(id) ON DELETE CASCADE,
--     ADD CONSTRAINT operations_target_account CHECK ((target_kind = 'aws') = (account_ref IS NOT NULL));
--   ALTER TABLE restore_tests DROP CONSTRAINT restore_tests_account_ref_fkey, ALTER COLUMN account_ref SET NOT NULL;
--   ALTER TABLE restore_tests ADD CONSTRAINT restore_tests_account_ref_fkey FOREIGN KEY (account_ref) REFERENCES aws_accounts(id) ON DELETE CASCADE;
ALTER TABLE operations DROP CONSTRAINT operations_target_account, DROP CONSTRAINT operations_account_ref_fkey;
ALTER TABLE operations
  ADD CONSTRAINT operations_account_ref_fkey FOREIGN KEY (account_ref) REFERENCES aws_accounts(id) ON DELETE SET NULL,
  -- An AWS operation without account_ref is one whose account was removed later; aws_account still names it.
  ADD CONSTRAINT operations_target_account CHECK (target_kind = 'aws' OR account_ref IS NULL);
ALTER TABLE restore_tests DROP CONSTRAINT restore_tests_account_ref_fkey, ALTER COLUMN account_ref DROP NOT NULL;
ALTER TABLE restore_tests
  ADD CONSTRAINT restore_tests_account_ref_fkey FOREIGN KEY (account_ref) REFERENCES aws_accounts(id) ON DELETE SET NULL;
