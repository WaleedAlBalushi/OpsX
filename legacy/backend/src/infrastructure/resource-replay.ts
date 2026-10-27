import { database } from '../persistence/database';

export async function replayInfrastructureMetrics() {
  const result = await database.query(`
    WITH tick AS (
      SELECT FLOOR(
        EXTRACT(EPOCH FROM NOW()) / 60
      )::bigint AS number
    ),
    targets AS (
      SELECT DISTINCT
        mc.id AS target_id,
        (mc.metadata->>'labReplaySourceComponentId')::uuid
          AS original_id,
        e.customer_id,
        b.environment_id,
        b.service_id
      FROM managed_components mc
      JOIN baseline_items bi ON bi.component_id = mc.id
      JOIN service_baselines b ON b.id = bi.baseline_id
      JOIN environments e ON e.id = b.environment_id
      WHERE mc.metadata->>'simulation' = 'true'
        AND bi.config->>'source' = 'BOTSV3_REPLAY'
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
    ),
    historical AS (
      SELECT
        t.*,
        o.id AS original_observation_id,
        o.integration_id,
        o.metric_key,
        o.value_number,
        o.unit,
        o.observed_at AS original_observed_at,
        ROW_NUMBER() OVER (
          PARTITION BY t.target_id, o.metric_key
          ORDER BY o.observed_at, o.id
        ) AS sequence,
        COUNT(*) OVER (
          PARTITION BY t.target_id, o.metric_key
        ) AS sample_count
      FROM targets t
      JOIN observations o
        ON o.managed_component_id = t.original_id
      WHERE o.observed_at >= '2018-01-01'
        AND o.observed_at < '2019-01-01'
        AND o.value_type = 'NUMBER'
        AND o.metric_key IN (
          'cpu_active_pct',
          'memory_used_pct',
          'disk_used_pct',
          'ec2_status_check_failed_max',
          'unhealthy_target_count_max'
        )
    ),
    selected AS (
      SELECT h.*, tick.number AS replay_tick
      FROM historical h
      CROSS JOIN tick
      WHERE h.sequence =
        (tick.number % h.sample_count) + 1
    )
    INSERT INTO observations (
      integration_id,
      managed_component_id,
      customer_id,
      environment_id,
      service_id,
      metric_key,
      value_type,
      value_number,
      unit,
      observed_at,
      received_at,
      provider_metadata
    )
    SELECT
      s.integration_id,
      s.target_id,
      s.customer_id,
      s.environment_id,
      s.service_id,
      s.metric_key,
      'NUMBER',
      s.value_number,
      s.unit,
      NOW(),
      NOW(),
      jsonb_build_object(
        'source', 'opsx_resource_replay',
        'simulation', true,
        'dataset', 'BOTSv3',
        'originalObservationId',
          s.original_observation_id,
        'originalObservedAt',
          s.original_observed_at,
        'replayTick', s.replay_tick
      )
    FROM selected s
    ON CONFLICT DO NOTHING
  `);

  console.log(
    `Infrastructure replay: ${result.rowCount ?? 0} samples`
  );
}
