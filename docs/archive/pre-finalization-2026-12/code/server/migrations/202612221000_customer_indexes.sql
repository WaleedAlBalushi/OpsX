-- Indexes on a shared Splunk that a person assigned to one customer (ADR-0025). A dedicated Splunk (connections.customer_id
-- set) needs no rows: all of it is that customer's. One customer per index on one Splunk, so nothing is counted twice.
-- Rollback: DROP TABLE customer_indexes;
CREATE TABLE customer_indexes (
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  index_name TEXT NOT NULL CHECK (index_name ~ '^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$'),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (connection_id, index_name)
);
CREATE INDEX customer_indexes_customer_idx ON customer_indexes (customer_id);
