-- Optional lab TCP reachability checks; no targets are enabled by default.
ALTER TABLE customer_issues
  ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS acknowledged_by TEXT,
  ADD COLUMN IF NOT EXISTS assigned_to TEXT;

CREATE TABLE IF NOT EXISTS customer_issue_notes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id BIGINT NOT NULL REFERENCES customer_issues(id),
  author TEXT NOT NULL CHECK (length(btrim(author)) BETWEEN 1 AND 80),
  content TEXT NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_issue_notes_history
  ON customer_issue_notes(issue_id,created_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS pipeline_probe_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  component_id UUID NOT NULL UNIQUE REFERENCES managed_components(id),
  protocol TEXT NOT NULL DEFAULT 'TCP' CHECK (protocol = 'TCP'),
  host TEXT NOT NULL CHECK (length(btrim(host)) BETWEEN 1 AND 253),
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  timeout_ms INTEGER NOT NULL DEFAULT 2000 CHECK (timeout_ms BETWEEN 100 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pipeline_probe_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id UUID NOT NULL REFERENCES pipeline_probe_targets(id),
  status TEXT NOT NULL CHECK (status IN ('REACHABLE','UNREACHABLE')),
  latency_ms INTEGER,
  error_message TEXT,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pipeline_probe_results_latest
  ON pipeline_probe_results(target_id,observed_at DESC,id DESC);

INSERT INTO assurance_rules (rule_key,rule_type,version,enabled,config)
VALUES
 ('LAB_PIPELINE_TCP','PIPELINE_MONITORING',1,TRUE,'{"evidence":"TCP_REACHABILITY","notTunnelHealth":true}'::jsonb),
 ('SPLUNK_PROCESSING_DIAGNOSTIC','PROCESSING_DIAGNOSTIC',1,TRUE,'{"source":"SPLUNK_INTERNAL_LOG","simulation":true}'::jsonb)
ON CONFLICT (rule_key,version) DO NOTHING;

-- Associate explicitly observed processing warnings with the lab processing component.
INSERT INTO baseline_items (
  baseline_id,item_type,component_id,metric_key,required,config
)
SELECT bi.baseline_id,'PROCESSING_DIAGNOSTIC',bi.component_id,
  'splunk_processing_diagnostic',TRUE,
  '{"source":"SPLUNK_INTERNAL","simulation":true}'::jsonb
FROM baseline_items bi
JOIN managed_components mc ON mc.id=bi.component_id
WHERE bi.item_type='PIPELINE_MONITORING'
  AND mc.pipeline_stage='PROCESSING'
  AND mc.metadata->>'logicalOnly'='true'
  AND NOT EXISTS (
    SELECT 1 FROM baseline_items check_bi
    WHERE check_bi.baseline_id=bi.baseline_id
      AND check_bi.component_id=bi.component_id
      AND check_bi.item_type='PROCESSING_DIAGNOSTIC'
  );

-- Explicit lab topology assumption, not a discovered network configuration.
-- Processing depends on SIEM, SIEM depends on Transport, Transport depends on Collector.
WITH stage_components AS (
 SELECT mc.id AS id,
  mc.metadata->>'opsxPipelineEnvironment' AS environment_id,
  mc.metadata->>'opsxPipelineService' AS service_id,
  mc.pipeline_stage AS stage
 FROM managed_components mc
 WHERE mc.metadata->>'logicalOnly' = 'true'
   AND mc.metadata->>'simulation' = 'true'
), edges AS (
 SELECT dep.id AS dependent_id, req.id AS dependency_id
 FROM stage_components dep
 JOIN stage_components req
  ON dep.environment_id = req.environment_id
  AND dep.service_id = req.service_id
  AND (dep.stage,req.stage) IN (
   ('PROCESSING','SIEM'),('SIEM','TRANSPORT'),('TRANSPORT','COLLECTOR')
  )
)
INSERT INTO component_dependencies (
 dependent_component_id, dependency_component_id, relationship_type,
 source_type, source_reference
)
SELECT e.dependent_id,e.dependency_id,'DEPENDS_ON','LAB_SIMULATION','OPSX_PIPELINE_ASSUMPTION'
FROM edges e
WHERE NOT EXISTS (
 SELECT 1 FROM component_dependencies cd
 WHERE cd.dependent_component_id=e.dependent_id
   AND cd.dependency_component_id=e.dependency_id
   AND cd.relationship_type='DEPENDS_ON'
   AND cd.effective_to IS NULL
);
