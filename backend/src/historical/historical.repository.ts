import { database } from '../persistence/database';

export class HistoricalRepository {

  async getInfrastructureSummary() {
    const result = await database.query(`
      SELECT
        i.id AS "integrationId",
        i.name AS "integrationName",
        m.managed_component_id AS "componentId",
        m.external_resource_type AS "resourceType",
        COALESCE(m.external_display_name, m.external_resource_id) AS resource,
        o.metric_key AS metric,
        o.unit,
        COUNT(*)::int AS samples,
        ROUND(AVG(o.value_number)::numeric, 2)::double precision AS average,
        MIN(o.value_number)::double precision AS minimum,
        MAX(o.value_number)::double precision AS maximum,
        MIN(o.observed_at) AS "windowStart",
        MAX(o.observed_at) AS "windowEnd",
        COUNT(*) FILTER (
          WHERE o.value_number > 0
            AND o.metric_key IN (
              'ec2_status_check_failed_max',
              'unhealthy_target_count_max'
            )
        )::int AS "samplesWithFailures"
      FROM observations o
      JOIN integrations i ON i.id = o.integration_id
      JOIN external_resource_mappings m
        ON m.id = o.external_mapping_id
        AND m.integration_id = o.integration_id
      WHERE o.provider_metadata->>'mode' = 'historical'
        AND o.value_type = 'NUMBER'
        AND o.metric_key IN (
          'cpu_active_pct', 'memory_used_pct', 'disk_used_pct',
          'ec2_status_check_failed_max', 'unhealthy_target_count_max'
        )
      GROUP BY i.id, i.name, m.id, m.managed_component_id,
               m.external_resource_type, m.external_display_name,
               m.external_resource_id, o.metric_key, o.unit
      ORDER BY resource, metric
    `);

    return {
      mode: 'historical',
      availability: result.rows.length ? 'AVAILABLE' : 'NO_DATA',
      interpretation:
        'Summaries of stored historical observations. Averages are unweighted across records. AWS failure samples count reporting periods, not distinct incidents. AWS resources retain their reported metric scope.',
      resources: result.rows,
    };
  }

  async getCpuSummary() {
    const thresholds = { warning: 70, critical: 90 };

    const result = await database.query(`
      SELECT
        i.id AS "integrationId",
        i.name AS "integrationName",
        m.managed_component_id AS "componentId",
        m.external_resource_id AS host,
        COUNT(*)::int AS samples,
        ROUND(AVG(o.value_number)::numeric, 2)::double precision
          AS "averageCpuPct",
        MAX(o.value_number)::double precision AS "peakCpuPct",
        COUNT(*) FILTER (
          WHERE o.value_number >= $1 AND o.value_number < $2
        )::int AS "warningSamples",
        COUNT(*) FILTER (
          WHERE o.value_number >= $2
        )::int AS "criticalSamples",
        MIN(o.observed_at) AS "windowStart",
        MAX(o.observed_at) AS "windowEnd"
      FROM observations o
      JOIN integrations i ON i.id = o.integration_id
      JOIN external_resource_mappings m
        ON m.id = o.external_mapping_id
        AND m.integration_id = o.integration_id
      WHERE o.metric_key = 'cpu_active_pct'
        AND o.value_type = 'NUMBER'
        AND o.value_number BETWEEN 0 AND 100
        AND o.provider_metadata->>'mode' = 'historical'
      GROUP BY i.id, i.name, m.id,
               m.managed_component_id, m.external_resource_id
      ORDER BY i.name, m.external_resource_id
    `, [thresholds.warning, thresholds.critical]);

    return {
      mode: 'historical',
      availability: result.rows.length ? 'AVAILABLE' : 'NO_DATA',
      metric: 'cpu_active_pct',
      unit: '%',
      thresholds: {
        ...thresholds,
        purpose: 'demo',
        comparison: 'greater than or equal',
      },
      interpretation:
        'Individual stored samples; not current host health or proof of root cause.',
      hosts: result.rows,
    };
  }
}
