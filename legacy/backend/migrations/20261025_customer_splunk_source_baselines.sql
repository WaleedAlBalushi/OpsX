BEGIN;

-- Prevent overlapping executions of this migration.
SELECT pg_advisory_xact_lock(20261025);

CREATE TEMP TABLE opsx_source_plan (
  customer TEXT,
  integration_name TEXT,
  index_name TEXT,
  host TEXT,
  PRIMARY KEY (customer, host)
) ON COMMIT DROP;

INSERT INTO opsx_source_plan VALUES
('Aster Finance','Splunk - Aster Finance (Lab)','opsx_aster','serverless'),
('Aster Finance','Splunk - Aster Finance (Lab)','opsx_aster','gacrux.i-0920036c8ca91e501'),
('Aster Finance','Splunk - Aster Finance (Lab)','opsx_aster','gacrux.i-06fea586f3d3c8ce8'),
('Aster Finance','Splunk - Aster Finance (Lab)','opsx_aster','gacrux.i-09cbc261e84259b54'),
('Aster Finance','Splunk - Aster Finance (Lab)','opsx_aster','gacrux.i-0cc93bade2b3cba63'),
('Cedar Logistics','Splunk - Cedar Logistics (Lab)','opsx_cedar','hoth'),
('Cedar Logistics','Splunk - Cedar Logistics (Lab)','opsx_cedar','mars.i-08e52f8b5a034012d'),
('Cedar Logistics','Splunk - Cedar Logistics (Lab)','opsx_cedar','matar'),
('Cedar Logistics','Splunk - Cedar Logistics (Lab)','opsx_cedar','FROTHLY-FW1'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','BSTOLL-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','BTUN-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','PCERF-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','FYODOR-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','MKRAEUS-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','JWORTOS-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','ABUNGST-L'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','SEPM'),
('Nova Retail','Splunk - Nova Retail (Lab)','opsx_nova','BGIST-L');

DO $migration$
DECLARE
  target RECORD;
  source_host RECORD;
  previous_baseline service_baselines%ROWTYPE;
  new_baseline_id UUID;
  integration_uuid UUID;
  component_uuid UUID;
  next_version INTEGER;
  freshness_config JSONB;
  freshness_metric TEXT;
  active_count INTEGER;
BEGIN
  IF (SELECT COUNT(*) FROM opsx_source_plan) <> 18 THEN
    RAISE EXCEPTION 'Expected exactly 18 source identities';
  END IF;

  IF EXISTS (
    SELECT LOWER(host)
    FROM opsx_source_plan
    GROUP BY LOWER(host)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'A source is assigned to multiple customers';
  END IF;

  FOR target IN
    SELECT DISTINCT customer, integration_name, index_name
    FROM opsx_source_plan
    ORDER BY customer
  LOOP

    SELECT id INTO integration_uuid
    FROM integrations
    WHERE name = target.integration_name
      AND connector_key = 'splunk'
      AND config->>'index' = target.index_name
      AND enabled = TRUE;

    IF integration_uuid IS NULL THEN
      RAISE EXCEPTION
        'Active Splunk integration missing for %', target.customer;
    END IF;

    -- Safe to rerun after this migration was already completed.
    IF EXISTS (
      SELECT 1
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      WHERE c.name = target.customer
        AND b.status = 'ACTIVE'
        AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
    ) THEN
      RAISE NOTICE '% already migrated', target.customer;
      CONTINUE;
    END IF;

    SELECT COUNT(*) INTO active_count
    FROM service_baselines b
    JOIN environments e ON e.id = b.environment_id
    JOIN customers c ON c.id = e.customer_id
    JOIN managed_services s ON s.id = b.service_id
    WHERE c.name = target.customer
      AND s.name = 'Managed Log Delivery'
      AND b.status = 'ACTIVE';

    IF active_count <> 1 THEN
      RAISE EXCEPTION
        'Expected one active log-delivery baseline for %, found %',
        target.customer, active_count;
    END IF;

    SELECT b.* INTO previous_baseline
    FROM service_baselines b
    JOIN environments e ON e.id = b.environment_id
    JOIN customers c ON c.id = e.customer_id
    JOIN managed_services s ON s.id = b.service_id
    WHERE c.name = target.customer
      AND s.name = 'Managed Log Delivery'
      AND b.status = 'ACTIVE';

    SELECT bi.config, bi.metric_key
    INTO freshness_config, freshness_metric
    FROM baseline_items bi
    WHERE bi.baseline_id = previous_baseline.id
      AND bi.item_type = 'SOURCE_FRESHNESS'
    LIMIT 1;

    IF freshness_metric IS DISTINCT FROM 'last_event_at'
       OR NULLIF(freshness_config->>'max_age_minutes','') IS NULL
    THEN
      RAISE EXCEPTION
        'Unexpected freshness configuration for %', target.customer;
    END IF;

    SELECT COALESCE(MAX(version),0)+1 INTO next_version
    FROM service_baselines
    WHERE environment_id = previous_baseline.environment_id
      AND service_id = previous_baseline.service_id;

    -- Preserve previous baseline as historical configuration.
    UPDATE service_baselines
    SET status = 'SUPERSEDED',
        effective_to = NOW(),
        updated_at = NOW()
    WHERE id = previous_baseline.id;

    INSERT INTO service_baselines (
      environment_id, service_id, version, status,
      source_type, source_reference, effective_from
    )
    VALUES (
      previous_baseline.environment_id,
      previous_baseline.service_id,
      next_version,
      'ACTIVE',
      'SPLUNK_BOTSV3_LAB',
      'BOTSV3_CUSTOMER_SPLUNK_V1',
      NOW()
    )
    RETURNING id INTO new_baseline_id;

    -- Copy every non-source check without altering its configuration.
    INSERT INTO baseline_items (
      baseline_id, item_type, component_id,
      metric_key, required, config
    )
    SELECT
      new_baseline_id, item_type, component_id,
      metric_key, required, config
    FROM baseline_items
    WHERE baseline_id = previous_baseline.id
      AND item_type <> 'SOURCE_FRESHNESS';

    -- Create new source components with original BOTSv3 identities.
    FOR source_host IN
      SELECT host
      FROM opsx_source_plan
      WHERE customer = target.customer
      ORDER BY host
    LOOP

      INSERT INTO managed_components (
        name, component_type, pipeline_stage,
        status, metadata
      )
      VALUES (
        source_host.host,
        'TELEMETRY_SOURCE',
        'SOURCE',
        'ACTIVE',
        jsonb_build_object(
          'provider', 'splunk',
          'dataset', 'BOTSv3',
          'simulation', TRUE,
          'customer', target.customer,
          'index', target.index_name,
          'sourceRole',
          CASE WHEN source_host.host = 'serverless'
            THEN 'AGGREGATE_FEED'
            ELSE 'SPLUNK_HOST_FIELD'
          END
        )
      )
      RETURNING id INTO component_uuid;

      INSERT INTO external_resource_mappings (
        integration_id, managed_component_id,
        external_resource_type,
        external_resource_id,
        external_display_name
      )
      VALUES (
        integration_uuid,
        component_uuid,
        'splunk_host',
        source_host.host,
        source_host.host
      );

      INSERT INTO baseline_items (
        baseline_id, item_type, component_id,
        metric_key, required, config
      )
      VALUES (
        new_baseline_id,
        'SOURCE_FRESHNESS',
        component_uuid,
        freshness_metric,
        TRUE,
        freshness_config || jsonb_build_object(
          'source', 'BOTSV3_CUSTOMER_SPLUNK_LAB',
          'simulation', TRUE,
          'index', target.index_name
        )
      );

    END LOOP;

    RAISE NOTICE '% migrated to baseline version %',
      target.customer, next_version;

  END LOOP;

  IF (
    SELECT COUNT(*)
    FROM baseline_items bi
    JOIN service_baselines b ON b.id = bi.baseline_id
    WHERE b.status = 'ACTIVE'
      AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
      AND bi.item_type = 'SOURCE_FRESHNESS'
  ) <> 18 THEN
    RAISE EXCEPTION 'Final source-count validation failed';
  END IF;

END
$migration$;

COMMIT;

-- Final migration summary
SELECT
  c.name AS customer,
  b.version,
  COUNT(*) FILTER (
    WHERE bi.item_type = 'SOURCE_FRESHNESS'
  ) AS source_checks,
  COUNT(*) FILTER (
    WHERE bi.item_type <> 'SOURCE_FRESHNESS'
  ) AS preserved_other_checks
FROM service_baselines b
JOIN environments e ON e.id = b.environment_id
JOIN customers c ON c.id = e.customer_id
JOIN baseline_items bi ON bi.baseline_id = b.id
WHERE b.status = 'ACTIVE'
  AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
GROUP BY c.name,b.version
ORDER BY c.name;
