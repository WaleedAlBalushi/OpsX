-- Two records of things OpsX measures itself.
-- Rollback: DROP TABLE server_status, volume_hours; restore the view from 202612151000 (without 'commands').

-- The last reachability check of a server (execution/status.ts). Its power state comes from the AWS inventory, not from here.
CREATE TABLE server_status (
  server_id UUID PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  reach TEXT NOT NULL CHECK (reach IN ('reachable', 'unreachable', 'unknown')),
  via TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  checked_at TIMESTAMPTZ NOT NULL,
  last_ok_at TIMESTAMPTZ           -- the last time it answered; NULL = never since OpsX checks
);

-- Events per index and whole hour, as Splunk reported them (assurance/volume-hours.ts). No row = not measured, never zero.
CREATE TABLE volume_hours (
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  index_name TEXT NOT NULL,
  hour TIMESTAMPTZ NOT NULL,
  events BIGINT NOT NULL CHECK (events >= 0),
  measured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),  -- the first read that covered it; later than the hour = filled in afterwards
  PRIMARY KEY (connection_id, index_name, hour)
);

-- The command route (ADR-0027) is a capability of a server like the others.
CREATE OR REPLACE VIEW server_capabilities AS
  SELECT c.server_id, 'splunk_control'::text AS capability, c.control_connection_id AS connection_id, c.enabled,
         c.splunk_connection_id, 'Splunk service control'::text AS label
    FROM splunk_controls c
  UNION ALL
  SELECT a.server_id, 'splunk_config_read', a.reader_connection_id, a.enabled, a.splunk_connection_id, 'Splunk configuration reader'
    FROM splunk_config_access a
  UNION ALL
  SELECT a.server_id, 'splunk_config_apply', a.applier_connection_id, a.enabled, a.splunk_connection_id, 'Splunk configuration apply step'
    FROM splunk_config_access a WHERE a.applier_connection_id IS NOT NULL
  UNION ALL
  SELECT f.server_id, 'files', f.connection_id, f.enabled, NULL::uuid, 'Server file reader' FROM server_file_access f
  UNION ALL
  SELECT r.server_id, 'discover', r.connection_id, r.enabled, NULL::uuid, 'Recovery agent' FROM recovery_agents r
  UNION ALL
  SELECT b.server_id, 'commands', b.connection_id, b.enabled, NULL::uuid, 'Diagnostic commands' FROM execution_bindings b JOIN connections k ON k.id = b.connection_id
   WHERE b.server_id IS NOT NULL AND (k.username = 'opsx-diag' OR k.settings->>'document' IN ('OpsX-Commands', 'OpsX-Diagnostic'));
