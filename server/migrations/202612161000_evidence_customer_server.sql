-- IA restructure S4 (docs/rebuild/IA_RESTRUCTURE.md §6): evidence records name their customer and server, and log
-- excerpts become a third kind besides a file and an effective view. Additive; the saved content never changes.
-- Rollback (owner approval): DELETE FROM situation_evidence WHERE kind = 'log';
--   ALTER TABLE situation_evidence DROP CONSTRAINT situation_evidence_kind_check,
--     ADD CONSTRAINT situation_evidence_kind_check CHECK (kind IN ('file', 'effective')),
--     DROP COLUMN customer_id, DROP COLUMN server_id;

ALTER TABLE situation_evidence
  ADD COLUMN customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  ADD COLUMN server_id UUID REFERENCES servers(id) ON DELETE SET NULL;

ALTER TABLE situation_evidence DROP CONSTRAINT situation_evidence_kind_check;
ALTER TABLE situation_evidence ADD CONSTRAINT situation_evidence_kind_check CHECK (kind IN ('file', 'effective', 'log'));

-- Existing records: derived from what they already point at, never guessed. The customer is the investigation's, or
-- (for a shared investigation) the target's own customer; a shared target stays without one. The server is the file
-- reader's server, or the server the Splunk configuration reader is set up on.
UPDATE situation_evidence e SET server_id = e.target_id
  WHERE e.source = 'server_files' AND e.server_id IS NULL AND EXISTS (SELECT 1 FROM servers v WHERE v.id = e.target_id);
UPDATE situation_evidence e SET server_id = a.server_id
  FROM splunk_config_access a
  WHERE e.source = 'splunk_config' AND e.server_id IS NULL AND a.splunk_connection_id = e.target_id;
UPDATE situation_evidence e SET customer_id = s.customer_id
  FROM situations s WHERE s.id = e.situation_id AND e.customer_id IS NULL AND s.customer_id IS NOT NULL;
UPDATE situation_evidence e SET customer_id = k.customer_id
  FROM connections k WHERE e.source = 'splunk_config' AND e.customer_id IS NULL AND k.id = e.target_id AND k.customer_id IS NOT NULL;
UPDATE situation_evidence e SET customer_id = v.customer_id
  FROM servers v WHERE e.source = 'server_files' AND e.customer_id IS NULL AND v.id = e.target_id AND v.customer_id IS NOT NULL;

CREATE INDEX situation_evidence_customer_idx ON situation_evidence (customer_id, captured_at DESC);
CREATE INDEX situation_evidence_server_idx ON situation_evidence (server_id, captured_at DESC);
