-- Which customers a user may see (Phase 8 M1). Existing users keep access to all of them. Additive only.
-- Rollback: DROP TABLE user_customers; ALTER TABLE users DROP COLUMN customer_scope;
ALTER TABLE users ADD COLUMN customer_scope TEXT NOT NULL DEFAULT 'all' CHECK (customer_scope IN ('all', 'list'));
-- An admin sees every customer: they manage users and connections, so a limit would only look like one.
ALTER TABLE users ADD CONSTRAINT users_admin_sees_all CHECK (role <> 'admin' OR customer_scope = 'all');
CREATE TABLE user_customers (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, customer_id)
);
CREATE INDEX user_customers_customer_idx ON user_customers (customer_id);
