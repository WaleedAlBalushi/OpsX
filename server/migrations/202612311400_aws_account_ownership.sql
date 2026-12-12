-- Final improvements part 4 (owner, 12 Dec): an AWS account is not one customer's just because one customer is linked
-- to it. The lab account holds Aster Finance's, Cedar Logistics' and OpsX's own servers, yet every untagged resource in
-- it was attributed to Cedar (the customer chosen when it was connected).
--
-- aws_account_customers keeps meaning "customers this account serves". What the account itself is, is now said once:
--   dedicated  every resource belongs to its one linked customer unless evidence says otherwise
--   shared     resources serve several customers: each one's owner comes from evidence only (an approved tag rule, the
--              OpsX server registered on that instance); without evidence it is unassigned, never guessed
--   internal   the provider's own infrastructure
-- Existing accounts become shared: OpsX stops guessing until an admin declares an account dedicated.
ALTER TABLE aws_accounts ADD COLUMN IF NOT EXISTS ownership TEXT NOT NULL DEFAULT 'shared';
DO $$ BEGIN
  ALTER TABLE aws_accounts ADD CONSTRAINT aws_accounts_ownership_check CHECK (ownership IN ('dedicated', 'shared', 'internal'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- The one customer that owns an account outright: only for a dedicated account with exactly one linked customer.
-- Everything that attributes a resource by its account reads this view, never aws_account_customers directly.
CREATE OR REPLACE VIEW aws_account_owners AS
  SELECT ac.account_id, ac.customer_id
  FROM aws_account_customers ac
  JOIN aws_accounts a ON a.id = ac.account_id
  WHERE a.ownership = 'dedicated'
    AND (SELECT count(*) FROM aws_account_customers x WHERE x.account_id = ac.account_id) = 1;
