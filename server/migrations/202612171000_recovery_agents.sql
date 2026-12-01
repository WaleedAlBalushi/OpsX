-- Recovery agent per server (ADR-0016, Phase 6 P6.2: discovery). Additive only. Rollback: DROP TABLE recovery_agents;

-- Per registered server: the separate recovery channel (SSM document OpsX-RecoveryExport or SSH user opsx-recover),
-- who may see what it discovered (engineer, SOC lead, admin; never viewers), who may later download its packages
-- (SOC lead, admin), and the last discovery. Empty by default: a fresh install shows "agent not set up".
CREATE TABLE recovery_agents (
  server_id UUID PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  view_roles TEXT[] NOT NULL DEFAULT '{}'
    CHECK (view_roles <@ ARRAY['engineer', 'soc_lead', 'admin']::TEXT[]),
  download_roles TEXT[] NOT NULL DEFAULT ARRAY['soc_lead', 'admin']::TEXT[]
    CHECK (download_roles <@ ARRAY['soc_lead', 'admin']::TEXT[]),
  enabled BOOLEAN NOT NULL DEFAULT true,
  -- What the agent last said about itself (version, root, OS, scope from /etc/opsx/recovery.conf).
  agent_info JSONB,
  agent_info_at TIMESTAMPTZ,
  -- Discovery: one at a time per server. The last good result stays when a later run fails.
  discovery_state TEXT NOT NULL DEFAULT 'none' CHECK (discovery_state IN ('none', 'running', 'done', 'failed')),
  discovery_started_at TIMESTAMPTZ,
  discovery_started_by UUID REFERENCES users(id),
  discovery_error TEXT,
  discovered_at TIMESTAMPTZ,
  summary JSONB,
  inventory JSONB,
  inventory_sha256 TEXT,
  updated_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX recovery_agents_connection_idx ON recovery_agents (connection_id);
