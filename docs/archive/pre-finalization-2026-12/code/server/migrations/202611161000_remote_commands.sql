-- Workflow Studio U4 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.4): allowed commands and per-server access checks.

-- A rule is a pattern ("journalctl -u <unit> -n <lines:1-500>"). Anyone who builds workflows may propose one; a SOC
-- lead or admin who did not write it approves it. Only approved rules let a command run.
CREATE TABLE command_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  pattern TEXT NOT NULL CHECK (length(pattern) BETWEEN 1 AND 1000),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  os TEXT NOT NULL DEFAULT 'linux' CHECK (os IN ('linux', 'windows')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'disabled')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
);
CREATE UNIQUE INDEX command_rules_pattern_unique ON command_rules (os, pattern) WHERE status <> 'disabled';

-- A server is reachable through a connection only after this check passed for that pair: sign-in (SSH host key
-- pinned by an admin) or SSM agent online, then one fixed harmless command (uname -s).
CREATE TABLE server_access_checks (
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'needs_trust')),
  detail TEXT NOT NULL DEFAULT '',
  host_key TEXT,          -- SSH: the pinned host key fingerprint (SHA256:…)
  offered_host_key TEXT,  -- SSH: what the server presented at the last check, waiting for an admin to trust it
  trusted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (server_id, connection_id)
);

-- A switch for remote commands alone, next to the switch for all workflows. Off = no command reaches any server.
ALTER TABLE workflow_settings ADD COLUMN remote_commands BOOLEAN NOT NULL DEFAULT true;
