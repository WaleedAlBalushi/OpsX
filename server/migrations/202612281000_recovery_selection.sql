-- Recovery simplified (ADR-0026 amendment 1): one selection model for "Back up now" and schedules, folders and files an
-- engineer adds by hand, secrets authorised once per schedule. Existing policies become selections with the same meaning.
-- Rollback: DROP TABLE recovery_custom_paths; ALTER TABLE backup_policies DROP COLUMN include_secrets, DROP COLUMN secrets_authorized_by;
--           (converted scopes keep working: level "selection" is understood by the same code.)

-- Folders and files discovery can't know about, added by an engineer for one server.
CREATE TABLE recovery_custom_paths (
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (path ~ '^/' AND path !~ '(^|/)\.\.(/|$)' AND length(path) <= 1024),
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (server_id, path)
);

-- Secrets (keys, credentials files) are in a schedule's backups only when a SOC lead or admin authorised that once.
ALTER TABLE backup_policies ADD COLUMN include_secrets BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN secrets_authorized_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Every policy as a selection: the same servers and items as before; a whole environment now also covers its folders
-- and OpsX itself (that is what "everything" means to the engineer).
UPDATE backup_policies SET scope = jsonb_build_object('level', 'selection', 'selection',
  CASE scope->>'level'
    WHEN 'environment' THEN jsonb_build_object('all', true)
    WHEN 'customer' THEN jsonb_build_object('groups', jsonb_build_array('customer:' || (scope->>'customerId')))
    WHEN 'unassigned' THEN jsonb_build_object('groups', jsonb_build_array('unassigned'))
    WHEN 'server' THEN jsonb_build_object('servers', COALESCE(scope->'serverIds', '[]'::jsonb))
    WHEN 'servers' THEN jsonb_build_object('servers', COALESCE(scope->'serverIds', '[]'::jsonb))
    WHEN 'target' THEN jsonb_build_object('targets', COALESCE(scope->'targets', '[]'::jsonb))
    WHEN 'opsx' THEN jsonb_build_object('opsx', true)
    ELSE '{}'::jsonb END)
WHERE scope->>'level' <> 'selection';
