BEGIN;

CREATE TEMP TABLE lab_assignments ON COMMIT DROP AS
SELECT DISTINCT ON (mc.id)
  mc.id AS original_id,
  mc.name AS original_name,
  c.id AS customer_id,
  c.name AS customer_name,
  b.environment_id,
  b.service_id,
  b.id AS baseline_id
FROM managed_components mc
JOIN customers c ON c.name =
  CASE
    WHEN mc.name ILIKE 'hoth%'
      THEN 'Aster Finance'

    WHEN mc.name ILIKE 'mars.%'
      OR mc.name LIKE '%i-08e52f8b5a034012d%'
      OR mc.name LIKE '%AutoScalingGroupName=[WebServers]%'
      THEN 'Cedar Logistics'

    WHEN mc.name ILIKE 'gacrux.%'
      OR mc.name LIKE '%i-0920036c8ca91e501%'
      OR mc.name LIKE '%LoadBalancer=%'
      THEN 'Nova Retail'

    ELSE NULL
  END
JOIN environments e ON e.customer_id = c.id
JOIN service_baselines b
  ON b.environment_id = e.id
WHERE c.status = 'ACTIVE'
  AND b.status = 'ACTIVE'
  AND b.service_id IS NOT NULL
  AND (b.effective_from IS NULL OR b.effective_from <= NOW())
  AND (b.effective_to IS NULL OR b.effective_to > NOW())
  AND EXISTS (
    SELECT 1
    FROM observations o
    WHERE o.managed_component_id = mc.id
      AND o.observed_at >= '2018-01-01'
      AND o.observed_at < '2019-01-01'
      AND o.metric_key IN (
        'cpu_active_pct',
        'memory_used_pct',
        'disk_used_pct',
        'ec2_status_check_failed_max',
        'unhealthy_target_count_max'
      )
  )
ORDER BY mc.id, b.version DESC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM lab_assignments) THEN
    RAISE EXCEPTION
      'No matching BOTSv3 resources found. Check lab assignments.';
  END IF;
END $$;

INSERT INTO managed_components (
  name, component_type, pipeline_stage,
  status, metadata
)
SELECT
  'SIM / ' || a.customer_name || ' / ' || a.original_name,
  'SIMULATED_INFRASTRUCTURE',
  CASE
    WHEN a.original_name LIKE '%LoadBalancer=%'
      THEN 'TRANSPORT'
    ELSE 'SOURCE'
  END,
  'ACTIVE',
  jsonb_build_object(
    'simulation', true,
    'dataset', 'BOTSv3',
    'labReplaySourceComponentId', a.original_id,
    'labCustomerId', a.customer_id,
    'historicalEvidence', true
  )
FROM lab_assignments a
WHERE NOT EXISTS (
  SELECT 1
  FROM managed_components mc
  WHERE mc.metadata->>'labReplaySourceComponentId'
          = a.original_id::text
    AND mc.metadata->>'labCustomerId'
          = a.customer_id::text
);

INSERT INTO baseline_items (
  baseline_id, item_type,
  component_id, metric_key,
  required, config
)
SELECT DISTINCT
  a.baseline_id,
  CASE o.metric_key
    WHEN 'cpu_active_pct' THEN 'CPU_UTILIZATION'
    WHEN 'memory_used_pct' THEN 'MEMORY_UTILIZATION'
    WHEN 'disk_used_pct' THEN 'DISK_UTILIZATION'
    WHEN 'ec2_status_check_failed_max' THEN 'EC2_STATUS'
    WHEN 'unhealthy_target_count_max' THEN 'LB_TARGET_HEALTH'
  END,
  sim.id,
  o.metric_key,
  TRUE,
  jsonb_build_object(
    'source', 'BOTSV3_REPLAY',
    'simulation', true,
    'historical', true
  )
FROM lab_assignments a
JOIN managed_components sim
  ON sim.metadata->>'labReplaySourceComponentId'
     = a.original_id::text
 AND sim.metadata->>'labCustomerId'
     = a.customer_id::text
JOIN observations o
  ON o.managed_component_id = a.original_id
WHERE o.observed_at >= '2018-01-01'
  AND o.observed_at < '2019-01-01'
  AND o.metric_key IN (
    'cpu_active_pct',
    'memory_used_pct',
    'disk_used_pct',
    'ec2_status_check_failed_max',
    'unhealthy_target_count_max'
  )
  AND NOT EXISTS (
    SELECT 1 FROM baseline_items bi
    WHERE bi.baseline_id = a.baseline_id
      AND bi.component_id = sim.id
      AND bi.metric_key = o.metric_key
      AND bi.config->>'source' = 'BOTSV3_REPLAY'
  );

SELECT
  customer_name,
  COUNT(*) AS historical_resources
FROM lab_assignments
GROUP BY customer_name
ORDER BY customer_name;

COMMIT;
