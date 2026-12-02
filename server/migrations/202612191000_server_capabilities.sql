-- What each server can do for OpsX and through which connection, read from the tables that already hold it (Phase 8).
-- A view, so there is no second copy of the truth. Rollback: DROP VIEW server_capabilities;
CREATE VIEW server_capabilities AS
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
  SELECT r.server_id, 'discover', r.connection_id, r.enabled, NULL::uuid, 'Recovery agent' FROM recovery_agents r;
