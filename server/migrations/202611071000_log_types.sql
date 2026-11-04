-- Advanced Telemetry Assurance (R1, 2026-11-04): expected log types per host.
-- A telemetry_logtype check watches one host + sourcetype ("index/host|sourcetype").
-- log_role: security (traffic, threat, authentication …) or health (system, heartbeat, status). When every approved
--   security log type of a host is missing, the host's security visibility is Broken even if health logs still arrive.
-- log_pattern: how the expectation was set — steady (arrives every hour), regular (a batch that repeats), or manual.
--   Event-driven log types (threat events, failed logins) are never given an absence limit: silence does not prove loss.
-- Rollback: ALTER TABLE baseline_items DROP COLUMN log_role, DROP COLUMN log_pattern;

ALTER TABLE baseline_items
  ADD COLUMN log_role TEXT CHECK (log_role IN ('security', 'health')),
  ADD COLUMN log_pattern TEXT CHECK (log_pattern IN ('steady', 'regular', 'manual'));
