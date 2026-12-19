-- Discovery → proposed baseline → approval → checks.
-- Facts are what a connection reports now; baseline items are what a human approved as expected.
-- Rollback: DROP TABLE assurance_results, baseline_items, discovered_facts, discovery_runs;
--           DROP TYPE baseline_status, baseline_provenance, check_condition, evidence_state;

CREATE TYPE baseline_status AS ENUM ('proposed', 'approved', 'ignored', 'superseded');
CREATE TYPE baseline_provenance AS ENUM ('learned', 'manual');
CREATE TYPE check_condition AS ENUM ('healthy', 'degraded', 'broken', 'unknown');
CREATE TYPE evidence_state AS ENUM ('fresh', 'stale', 'empty', 'integration_failed', 'not_configured', 'never_observed');

CREATE TABLE discovery_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  steps JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX discovery_runs_connection_idx ON discovery_runs (connection_id, started_at DESC);

-- Latest value of each fact a connection reports (one row per connection, kind, subject).
CREATE TABLE discovered_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  value JSONB NOT NULL,
  source TEXT NOT NULL,
  source_time TIMESTAMPTZ,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, kind, subject)
);

-- Expected values per customer. A change never edits an approved row: it adds a new proposed version.
CREATE TABLE baseline_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  area assurance_area NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  expected_value NUMERIC NOT NULL,
  unit TEXT NOT NULL,
  provenance baseline_provenance NOT NULL,
  provenance_note TEXT NOT NULL,
  fact_id UUID REFERENCES discovered_facts(id) ON DELETE SET NULL,
  status baseline_status NOT NULL DEFAULT 'proposed',
  version INTEGER NOT NULL DEFAULT 1,
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX baseline_items_customer_idx ON baseline_items (customer_id, status);
CREATE UNIQUE INDEX baseline_items_one_approved ON baseline_items (customer_id, kind, subject) WHERE status = 'approved';
CREATE UNIQUE INDEX baseline_items_one_proposed ON baseline_items (customer_id, kind, subject) WHERE status = 'proposed';

CREATE TABLE assurance_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  baseline_item_id UUID NOT NULL REFERENCES baseline_items(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  condition check_condition NOT NULL,
  evidence evidence_state NOT NULL,
  expected TEXT NOT NULL,
  actual TEXT,
  explanation TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  source_time TIMESTAMPTZ,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX assurance_results_item_idx ON assurance_results (baseline_item_id, evaluated_at DESC);
CREATE INDEX assurance_results_customer_idx ON assurance_results (customer_id, evaluated_at DESC);
