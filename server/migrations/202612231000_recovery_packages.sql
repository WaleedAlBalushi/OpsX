-- Phase 6 (ADR-0016): exports, packages, restores, schedules and restore evidence.
-- OpsX keeps only PUBLIC recovery keys; private keys stay with the owner's engineers. Package data lives in a store
-- (OpsX's own volume, or a folder on the server), never in this database: here only the index, hashes and state.
-- Rollback: DROP TABLE recovery_tests, recovery_schedules, recovery_packages, recovery_jobs, recovery_stores, recovery_keys;

CREATE TABLE recovery_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  public_key TEXT NOT NULL UNIQUE CHECK (public_key ~ '^age1[0-9a-z]{58}$'),
  role TEXT NOT NULL CHECK (role IN ('primary', 'break_glass')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at TIMESTAMPTZ
);

CREATE TABLE recovery_stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 80),
  -- opsx: OpsX's own volume, reached by the agent at agent_url; folder: a folder on each source server (a mounted disk).
  kind TEXT NOT NULL CHECK (kind IN ('opsx', 'folder')),
  agent_url TEXT CHECK (agent_url IS NULL OR agent_url ~ '^https?://'),
  tls_pin TEXT CHECK (tls_pin IS NULL OR tls_pin ~ '^[0-9a-f]{64}$'),
  folder TEXT CHECK (folder IS NULL OR folder ~ '^/'),
  off_site BOOLEAN NOT NULL DEFAULT false,
  quota_bytes BIGINT CHECK (quota_bytes IS NULL OR quota_bytes > 0),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'opsx' AND agent_url IS NOT NULL) OR (kind = 'folder' AND folder IS NOT NULL))
);

CREATE TABLE recovery_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES recovery_stores(id),
  options JSONB NOT NULL,
  interval_hours INT NOT NULL CHECK (interval_hours BETWEEN 1 AND 720),
  keep_last INT NOT NULL CHECK (keep_last BETWEEN 1 AND 365),
  enabled BOOLEAN NOT NULL DEFAULT false,
  -- A schedule runs only once a SOC lead or admin other than its creator approved it (a standing approval, A7).
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ
);

CREATE TABLE recovery_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('export', 'restore')),
  server_id UUID REFERENCES servers(id) ON DELETE SET NULL,
  server_name TEXT NOT NULL,
  store_id UUID REFERENCES recovery_stores(id),
  package_id UUID,
  schedule_id UUID REFERENCES recovery_schedules(id) ON DELETE SET NULL,
  options JSONB NOT NULL,
  preview JSONB NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  state TEXT NOT NULL DEFAULT 'pending_approval' CHECK (state IN ('pending_approval', 'rejected', 'approved', 'preparing', 'running',
    'waiting', 'done', 'failed', 'cancelled', 'interrupted')),
  progress JSONB,
  error TEXT,
  -- Upload or download token for the agent: only its SHA-256 is kept, and only until the job ends.
  token_hash TEXT,
  token_expires_at TIMESTAMPTZ,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  admin_override BOOLEAN NOT NULL DEFAULT false,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  polled_at TIMESTAMPTZ
);
CREATE INDEX recovery_jobs_state_idx ON recovery_jobs (state);
CREATE INDEX recovery_jobs_server_idx ON recovery_jobs (server_id, requested_at DESC);

CREATE TABLE recovery_packages (
  id UUID PRIMARY KEY,
  job_id UUID REFERENCES recovery_jobs(id) ON DELETE SET NULL,
  server_id UUID REFERENCES servers(id) ON DELETE SET NULL,
  server_name TEXT NOT NULL,
  store_id UUID REFERENCES recovery_stores(id),
  schedule_id UUID REFERENCES recovery_schedules(id) ON DELETE SET NULL,
  name TEXT NOT NULL UNIQUE CHECK (name ~ '^opsx-recovery-[A-Za-z0-9._-]+$'),
  state TEXT NOT NULL CHECK (state IN ('complete', 'incomplete')),
  bytes BIGINT NOT NULL DEFAULT 0,
  files INT NOT NULL DEFAULT 0,
  index JSONB NOT NULL,
  index_sha256 TEXT NOT NULL,
  signature TEXT,
  key_fingerprints TEXT[] NOT NULL DEFAULT '{}',
  components JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- L1: the stored files still match the index (re-hashed by the worker).
  integrity_at TIMESTAMPTZ,
  integrity_ok BOOLEAN,
  integrity_detail TEXT,
  held BOOLEAN NOT NULL DEFAULT false,
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX recovery_packages_server_idx ON recovery_packages (server_id, created_at DESC);

-- Restore evidence: L2 decryptable, L3 restored, L4 application checks passed. From an OpsX-driven restore ("opsx") or
-- a report an engineer imported ("import", engineer-submitted evidence).
CREATE TABLE recovery_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES recovery_packages(id) ON DELETE CASCADE,
  job_id UUID REFERENCES recovery_jobs(id) ON DELETE SET NULL,
  level INT NOT NULL CHECK (level BETWEEN 2 AND 4),
  summary TEXT NOT NULL CHECK (summary IN ('recovered', 'partially_recovered', 'failed')),
  destination TEXT,
  report JSONB NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('opsx', 'import')),
  imported_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
