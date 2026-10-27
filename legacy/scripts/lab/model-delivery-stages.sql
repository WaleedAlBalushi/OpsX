BEGIN;

WITH scopes AS (
  SELECT DISTINCT
    b.environment_id,
    b.service_id,
    c.name AS customer
  FROM service_baselines b
  JOIN environments e ON e.id = b.environment_id
  JOIN customers c ON c.id = e.customer_id
  WHERE c.name IN (
    'Aster Finance',
    'Cedar Logistics',
    'Nova Retail'
  )
    AND b.status = 'ACTIVE'
    AND b.service_id IS NOT NULL
    AND (b.effective_from IS NULL OR b.effective_from <= NOW())
    AND (b.effective_to IS NULL OR b.effective_to > NOW())
),
stages(stage, display_name, position) AS (
  VALUES
    ('COLLECTOR', 'Collector', 1),
    ('TRANSPORT', 'VPN / Transport', 2),
    ('SIEM', 'SIEM Platform', 3),
    ('PROCESSING', 'Log Processing', 4)
)
INSERT INTO managed_components (
  name, component_type, pipeline_stage, status, metadata
)
SELECT
  'LAB / ' || sc.customer || ' / ' || st.display_name,
  'SIMULATED_LOGICAL_STAGE',
  st.stage,
  'ACTIVE',
  jsonb_build_object(
    'simulation', true,
    'logicalOnly', true,
    'monitoringConfigured', false,
    'opsxPipelineEnvironment', sc.environment_id,
    'opsxPipelineService', sc.service_id,
    'opsxPipelineStage', st.stage,
    'pipelinePosition', st.position
  )
FROM scopes sc
CROSS JOIN stages st
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components mc
  WHERE mc.metadata->>'opsxPipelineEnvironment'
        = sc.environment_id::text
    AND mc.metadata->>'opsxPipelineService'
        = sc.service_id::text
    AND mc.metadata->>'opsxPipelineStage'
        = st.stage
);

INSERT INTO baseline_items (
  baseline_id, item_type, component_id,
  metric_key, required, config
)
SELECT
  b.id,
  'PIPELINE_MONITORING',
  mc.id,
  'operational_state',
  TRUE,
  jsonb_build_object(
    'simulation', true,
    'evidenceSource', 'NOT_CONNECTED',
    'monitoringStatus', 'UNKNOWN'
  )
FROM service_baselines b
JOIN environments e ON e.id = b.environment_id
JOIN customers c ON c.id = e.customer_id
JOIN managed_components mc
  ON mc.metadata->>'opsxPipelineEnvironment'
       = b.environment_id::text
 AND mc.metadata->>'opsxPipelineService'
       = b.service_id::text
WHERE c.name IN (
  'Aster Finance',
  'Cedar Logistics',
  'Nova Retail'
)
  AND b.status = 'ACTIVE'
  AND (b.effective_from IS NULL OR b.effective_from <= NOW())
  AND (b.effective_to IS NULL OR b.effective_to > NOW())
  AND NOT EXISTS (
    SELECT 1
    FROM baseline_items bi
    WHERE bi.baseline_id = b.id
      AND bi.component_id = mc.id
      AND bi.item_type = 'PIPELINE_MONITORING'
  );

COMMIT;

SELECT
  c.name AS customer,
  mc.pipeline_stage AS stage,
  COUNT(*) AS components
FROM managed_components mc
JOIN environments e
  ON e.id::text =
     mc.metadata->>'opsxPipelineEnvironment'
JOIN customers c ON c.id = e.customer_id
WHERE mc.metadata->>'logicalOnly' = 'true'
GROUP BY c.name, mc.pipeline_stage
ORDER BY c.name, mc.pipeline_stage;
