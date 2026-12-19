-- Phase 3: Splunk Search Studio and macros (ADR-0012).
-- Additive only. Rollback (nothing else depends on these tables):
--   DROP TABLE spl_runs; DROP TABLE spl_search_versions; DROP TABLE spl_searches; DROP TABLE splunk_search_access;

-- Who may run searches on which Splunk (separate from seeing it), and the optional macro-change token.
CREATE TABLE splunk_search_access (
  splunk_connection_id UUID PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
  run_roles TEXT[] NOT NULL DEFAULT '{}'
    CHECK (run_roles <@ ARRAY['engineer', 'soc_lead', 'admin']::TEXT[]),
  environment TEXT NOT NULL DEFAULT 'production'
    CHECK (environment IN ('production', 'staging', 'test', 'lab')),
  macro_secret_id UUID REFERENCES secrets(id) ON DELETE SET NULL,
  macro_username TEXT,
  updated_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The library: OpsX searches and OpsX-only shortcuts. Versions are immutable; approval pins one version.
CREATE TABLE spl_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('search', 'shortcut')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '',
  current_version INT NOT NULL DEFAULT 1,
  approved_version INT,
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (approved_version IS NULL OR approved_version <= current_version)
);
CREATE UNIQUE INDEX spl_searches_name ON spl_searches (kind, lower(name)) WHERE NOT archived;

CREATE TABLE spl_search_versions (
  search_id UUID NOT NULL REFERENCES spl_searches(id) ON DELETE CASCADE,
  version INT NOT NULL CHECK (version >= 1),
  spl TEXT NOT NULL CHECK (length(spl) BETWEEN 1 AND 20000),
  params JSONB NOT NULL DEFAULT '[]'::jsonb,
  earliest TEXT NOT NULL DEFAULT '-1h',
  latest TEXT NOT NULL DEFAULT 'now',
  note TEXT,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (search_id, version)
);

-- One row per Splunk per batch: what ran where, and what came back.
CREATE TABLE spl_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL,
  search_id UUID REFERENCES spl_searches(id) ON DELETE SET NULL,
  search_version INT,
  search_name TEXT,
  connection_id UUID REFERENCES connections(id) ON DELETE SET NULL,
  connection_name TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  spl TEXT NOT NULL,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  expanded TEXT,
  macros JSONB NOT NULL DEFAULT '[]'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  commands TEXT[] NOT NULL DEFAULT '{}',
  earliest TEXT NOT NULL,
  latest TEXT NOT NULL,
  max_rows INT NOT NULL CHECK (max_rows BETWEEN 1 AND 5000),
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'running', 'done', 'failed', 'refused', 'timeout', 'cancelled', 'interrupted')),
  sid TEXT,
  result_count INT,
  rows_kept INT,
  capped BOOLEAN NOT NULL DEFAULT FALSE,
  duration_ms INT,
  error TEXT,
  fields JSONB,
  results JSONB,
  requested_by UUID NOT NULL REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  situation_ref UUID REFERENCES situations(id) ON DELETE SET NULL
);
CREATE INDEX spl_runs_batch ON spl_runs (batch_id);
CREATE INDEX spl_runs_recent ON spl_runs (requested_at DESC);
CREATE INDEX spl_runs_connection ON spl_runs (connection_id, requested_at DESC);
CREATE INDEX spl_runs_situation ON spl_runs (situation_ref) WHERE situation_ref IS NOT NULL;
CREATE INDEX spl_runs_open ON spl_runs (state) WHERE state IN ('queued', 'running');
