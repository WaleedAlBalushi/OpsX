-- One topology model (2026-11-06): components and relationships a person records, and saved diagram positions. Discovered
-- resources stay in discovered_facts and are never copied here. A person-recorded item has no health evidence.
-- customer_id NULL means a shared component. recorded_dependencies is copied here and retired, to be dropped later.
-- Rollback: DROP TABLE topology_layouts, topology_links, topology_nodes;
CREATE TABLE topology_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  site TEXT CHECK (length(site) <= 120),
  address TEXT CHECK (length(address) <= 200),
  note TEXT CHECK (length(note) <= 500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX topology_nodes_customer_idx ON topology_nodes (customer_id);

CREATE TABLE topology_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  relation TEXT NOT NULL,
  note TEXT CHECK (length(note) <= 500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_key <> to_key)
);
CREATE UNIQUE INDEX topology_links_unique ON topology_links (from_key, to_key, relation);
CREATE INDEX topology_links_customer_idx ON topology_links (customer_id);

-- view is 'fleet' or a customer id. Positions are per view, so one diagram never moves another.
CREATE TABLE topology_layouts (
  view TEXT NOT NULL,
  node_key TEXT NOT NULL,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (view, node_key)
);

INSERT INTO topology_nodes (id, customer_id, kind, name, note, created_by, created_at)
SELECT id, customer_id, kind, name, note, created_by, created_at FROM recorded_dependencies;

-- Stages were an ordered list: keep that order as links, ending at the customer's Splunk.
INSERT INTO topology_links (customer_id, from_key, to_key, relation, created_by)
SELECT customer_id, 'm:' || id, 'm:' || next_id, 'sends_to', created_by
FROM (SELECT *, lead(id) OVER (PARTITION BY customer_id ORDER BY position, created_at) AS next_id
      FROM recorded_dependencies) s
WHERE next_id IS NOT NULL;

INSERT INTO topology_links (customer_id, from_key, to_key, relation, created_by)
SELECT DISTINCT ON (r.id, k.id) r.customer_id, 'm:' || r.id, 'splunk:' || k.id, 'sends_to', r.created_by
FROM recorded_dependencies r
JOIN connections k ON k.customer_id = r.customer_id AND k.kind = 'splunk'
WHERE r.id = (SELECT x.id FROM recorded_dependencies x WHERE x.customer_id = r.customer_id
              ORDER BY x.position DESC, x.created_at DESC LIMIT 1);

COMMENT ON TABLE recorded_dependencies IS 'Retired 2026-11-06, copied to topology_nodes. Drop in a later migration.';
