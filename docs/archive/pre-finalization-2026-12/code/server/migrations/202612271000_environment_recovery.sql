-- Environment-wide recovery (ADR-0026): scoped backup policies, a signature catalog, OpsX's own backups, measured S3
-- usage, environment manifests. Existing backups, repositories and schedules are kept; each schedule becomes a policy.
-- Rollback: DROP TABLE environment_manifests, backup_policies, recovery_signatures, opsx_installation;
--           ALTER TABLE recovery_jobs DROP COLUMN policy_id, DROP COLUMN target_key, DROP COLUMN attempt, DROP COLUMN retry_of;
--           ALTER TABLE recovery_packages DROP COLUMN policy_id, DROP COLUMN target_key;
--           ALTER TABLE backup_repos DROP COLUMN scope_server, DROP COLUMN s3_bytes, DROP COLUMN s3_objects, DROP COLUMN measured_at,
--             DROP COLUMN measure_error; then restore the jobs kind check and NOT NULL on backup_repos.server_id.

-- This OpsX installation's own id: the folder name of its own backups (repos/<nil customer>/<id>/opsx-self/).
CREATE TABLE opsx_installation (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  installation_id UUID NOT NULL DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO opsx_installation DEFAULT VALUES ON CONFLICT DO NOTHING;

-- A repository either belongs to a server's target or to OpsX itself (scope_server = the installation id, no server row).
ALTER TABLE backup_repos ALTER COLUMN server_id DROP NOT NULL,
  ADD COLUMN scope_server UUID,
  ADD COLUMN s3_bytes BIGINT,
  ADD COLUMN s3_objects BIGINT,
  ADD COLUMN measured_at TIMESTAMPTZ,
  ADD COLUMN measure_error TEXT,
  ADD CONSTRAINT backup_repos_owner_check CHECK (server_id IS NOT NULL OR scope_server IS NOT NULL);
CREATE UNIQUE INDEX backup_repos_self_idx ON backup_repos (scope_server, app_key) WHERE server_id IS NULL;

-- What the newest discovery added or removed (target keys), for the change log and "new since the last discovery".
ALTER TABLE recovery_agents ADD COLUMN changes JSONB;

-- Recognising programs is data: built-in signatures live in code, these are the ones an admin adds.
CREATE TABLE recovery_signatures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  -- {exe?: regex on the program path, image?: regex on a container image, unit?: regex on a systemd unit}
  match JSONB NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('database', 'application', 'web', 'queue', 'search', 'cache', 'monitoring', 'security', 'other')),
  -- files: a live copy of its folders is safe; maintenance: only with the service stopped; dump: its own tool (built in);
  -- none: nothing to keep (stateless)
  method TEXT NOT NULL CHECK (method IN ('files', 'maintenance', 'none')),
  data_paths TEXT[] NOT NULL DEFAULT '{}',
  config_paths TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT CHECK (length(notes) <= 1000),
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Backup policies with a scope (ADR-0026 §4): one target, a server, servers, a customer, unassigned servers or everything.
CREATE TABLE backup_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  -- {level: target|server|servers|customer|unassigned|environment|opsx, serverIds?, customerId?, targets?: [{serverId, key}],
  --  includeFolders?: bool, exclude?: [target keys]}
  scope JSONB NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'complete' CHECK (backup_type IN ('config', 'data', 'complete')),
  -- {kind: interval|daily|weekly|monthly, everyHours?, times?: ["HH:MM"], weekdays?: [1-7], monthDays?: [1-31], tz}
  schedule JSONB NOT NULL,
  keep_last INT NOT NULL CHECK (keep_last BETWEEN 1 AND 365),
  retries INT NOT NULL DEFAULT 2 CHECK (retries BETWEEN 0 AND 5),
  rate_mib INT CHECK (rate_mib IS NULL OR rate_mib BETWEEN 1 AND 10000),
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paused')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_run_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  legacy_schedule_id UUID UNIQUE
);

ALTER TABLE recovery_jobs DROP CONSTRAINT IF EXISTS recovery_jobs_kind_check;
ALTER TABLE recovery_jobs ADD CONSTRAINT recovery_jobs_kind_check CHECK (kind IN ('export', 'restore', 'self')),
  ADD COLUMN policy_id UUID REFERENCES backup_policies(id) ON DELETE SET NULL,
  ADD COLUMN target_key TEXT,
  ADD COLUMN attempt INT NOT NULL DEFAULT 1,
  ADD COLUMN retry_of UUID REFERENCES recovery_jobs(id) ON DELETE SET NULL;
CREATE INDEX recovery_jobs_policy_idx ON recovery_jobs (policy_id, requested_at DESC);
ALTER TABLE recovery_packages ADD COLUMN policy_id UUID REFERENCES backup_policies(id) ON DELETE SET NULL,
  ADD COLUMN target_key TEXT;

-- Each existing schedule becomes a one-target policy with the same interval, keep count and approval.
INSERT INTO backup_policies (name, scope, backup_type, schedule, keep_last, state, approved_by, approved_at, created_by, created_at, next_run_at, last_run_at, legacy_schedule_id)
SELECT 'Backup of ' || COALESCE(sc.options->'apps'->>0, 'a server') || ' on ' || s.name,
  jsonb_build_object('level', 'target', 'targets', jsonb_build_array(jsonb_build_object('serverId', sc.server_id, 'key', COALESCE(sc.options->'apps'->>0, 'docker:docker')))),
  COALESCE(NULLIF(sc.options->>'backupType', ''), 'complete'),
  jsonb_build_object('kind', 'interval', 'everyHours', sc.interval_hours, 'tz', 'UTC'),
  sc.keep_last, CASE WHEN sc.enabled THEN 'active' ELSE 'paused' END, sc.approved_by, sc.approved_at, sc.created_by, sc.created_at, sc.next_run_at, sc.last_run_at, sc.id
FROM recovery_schedules sc JOIN servers s ON s.id = sc.server_id
WHERE jsonb_typeof(sc.options->'apps') = 'array' AND jsonb_array_length(sc.options->'apps') = 1;
UPDATE recovery_jobs j SET policy_id = p.id, target_key = j.options->'apps'->>0 FROM backup_policies p WHERE p.legacy_schedule_id = j.schedule_id;
UPDATE recovery_jobs SET target_key = options->'apps'->>0 WHERE target_key IS NULL AND jsonb_typeof(options->'apps') = 'array' AND jsonb_array_length(options->'apps') = 1;
UPDATE recovery_packages p SET policy_id = j.policy_id, target_key = j.target_key FROM recovery_jobs j WHERE j.id = p.job_id;
-- The old schedules stop running (their policies run instead); the rows stay for history.
UPDATE recovery_schedules SET enabled = false;

-- Environment manifests (ADR-0026 §9): what a move to another provider needs, referencing backups by snapshot id.
CREATE TABLE environment_manifests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope JSONB NOT NULL,
  summary JSONB NOT NULL,
  body JSONB NOT NULL,
  sha256 TEXT NOT NULL,
  stored_snapshot TEXT,
  stored_error TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
