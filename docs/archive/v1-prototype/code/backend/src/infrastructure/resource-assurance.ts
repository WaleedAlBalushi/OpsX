import { database } from '../persistence/database';

export async function evaluateLabResources() {
  const requirements = await database.query(`
    SELECT
      b.environment_id,
      b.service_id,
      bi.component_id,
      bi.item_type,
      bi.metric_key,
      mc.pipeline_stage,
      ar.id AS rule_id,
      o.id AS observation_id,
      o.value_number,
      o.observed_at,
      o.provider_metadata
    FROM baseline_items bi
    JOIN service_baselines b ON b.id = bi.baseline_id
    JOIN managed_components mc ON mc.id = bi.component_id
    JOIN assurance_rules ar
      ON ar.rule_key = 'LAB_RESOURCE_METRIC'
      AND ar.enabled = TRUE
    LEFT JOIN LATERAL (
      SELECT id, value_number, observed_at, provider_metadata
      FROM observations
      WHERE managed_component_id = bi.component_id
        AND metric_key = bi.metric_key
        AND provider_metadata->>'source' = 'opsx_resource_replay'
        AND observed_at >= NOW() - INTERVAL '3 minutes'
      ORDER BY observed_at DESC, id DESC
      LIMIT 1
    ) o ON TRUE
    WHERE bi.config->>'source' = 'BOTSV3_REPLAY'
      AND b.status = 'ACTIVE'
      AND (b.effective_from IS NULL OR b.effective_from <= NOW())
      AND (b.effective_to IS NULL OR b.effective_to > NOW())
  `);

  const summary: Record<string, number> = {
    HEALTHY: 0,
    WARNING: 0,
    CRITICAL: 0,
    UNKNOWN: 0,
  };

  for (const r of requirements.rows) {
    const value = r.observation_id === null
      ? null : Number(r.value_number);

    let status = 'UNKNOWN';

    if (value !== null && Number.isFinite(value) && value >= 0) {
      if (r.metric_key === 'ec2_status_check_failed_max') {
        status = value > 0 ? 'CRITICAL' : 'HEALTHY';

      } else if (r.metric_key === 'unhealthy_target_count_max') {
        status = value > 0 ? 'WARNING' : 'HEALTHY';

      } else if (value <= 100) {
        const warning = r.metric_key === 'cpu_active_pct' ? 70 : 80;

        status = value >= 90 ? 'CRITICAL'
          : value >= warning ? 'WARNING'
          : 'HEALTHY';
      }
    }

    const reason = status === 'UNKNOWN'
      ? `Fresh simulated ${r.metric_key} evidence unavailable.`
      : `BOTSv3 simulated replay: ${r.metric_key}=${value}. Original historical sample; not live production health.`;

    const saved = await database.query(`
      INSERT INTO assurance_results (
        environment_id,
        service_id,
        managed_component_id,
        rule_id,
        check_type,
        pipeline_stage,
        status,
        data_confidence,
        actual_snapshot,
        reason,
        observed_at,
        evaluated_at
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW()
      )
      RETURNING id
    `, [
      r.environment_id,
      r.service_id,
      r.component_id,
      r.rule_id,
      r.item_type,
      r.pipeline_stage,
      status,
      status === 'UNKNOWN' ? 'UNAVAILABLE' : 'PARTIAL',
      JSON.stringify({
        simulation: true,
        dataset: 'BOTSv3',
        metric: r.metric_key,
        value,
        originalObservedAt:
          r.provider_metadata?.originalObservedAt ?? null,
      }),
      reason,
      r.observed_at,
    ]);

    if (r.observation_id) {
      await database.query(`
        INSERT INTO assurance_result_observations (
          assurance_result_id, observation_id
        )
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
      `, [saved.rows[0].id, r.observation_id]);
    }

    summary[status]++;
  }

  console.log('Resource assurance:', summary);
}
