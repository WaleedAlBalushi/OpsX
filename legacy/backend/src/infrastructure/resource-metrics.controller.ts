import {
  Controller, Get, Param, ParseUUIDPipe,
} from '@nestjs/common';
import { database } from '../persistence/database';

const metricNames: Record<string, string> = {
  cpu_active_pct: 'CPU Utilization',
  memory_used_pct: 'Memory Utilization',
  disk_used_pct: 'Disk Utilization',
  ec2_status_check_failed_max: 'EC2 Status Checks',
  unhealthy_target_count_max: 'Unhealthy Load Balancer Targets',
  operational_state: 'Operational State',
};

function assess(key: string, value: number | string | null) {
  if (value === null) return 'UNKNOWN';

  if (key === 'operational_state') {
    const state = String(value).toUpperCase();
    if (state === 'UP') return 'HEALTHY';
    if (state === 'DEGRADED') return 'WARNING';
    if (state === 'DOWN') return 'CRITICAL';
    return 'UNKNOWN';
  }

  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 'UNKNOWN';

  if (key === 'ec2_status_check_failed_max')
    return n > 0 ? 'CRITICAL' : 'HEALTHY';

  if (key === 'unhealthy_target_count_max')
    return n > 0 ? 'WARNING' : 'HEALTHY';

  const warning = key === 'cpu_active_pct' ? 70 : 80;
  return n >= 90 ? 'CRITICAL'
    : n >= warning ? 'WARNING'
    : 'HEALTHY';
}

@Controller('infrastructure/resource-metrics')
export class ResourceMetricsController {
  @Get(':environmentId/:serviceId')
  async getMetrics(
    @Param('environmentId', new ParseUUIDPipe())
    environmentId: string,
    @Param('serviceId', new ParseUUIDPipe())
    serviceId: string,
  ) {
    const result = await database.query(`
      WITH scoped AS (
        SELECT DISTINCT
          mc.id,
          mc.name,
          mc.component_type,
          mc.pipeline_stage
        FROM service_baselines b
        JOIN baseline_items bi ON bi.baseline_id = b.id
        JOIN managed_components mc ON mc.id = bi.component_id
        WHERE b.environment_id = $1
          AND b.service_id = $2
          AND b.status = 'ACTIVE'
          AND mc.status = 'ACTIVE'
          AND (b.effective_from IS NULL OR b.effective_from <= NOW())
          AND (b.effective_to IS NULL OR b.effective_to > NOW())
      )
      SELECT
        sc.id AS "componentId",
        sc.name AS "componentName",
        sc.component_type AS "componentType",
        sc.pipeline_stage AS "pipelineStage",
        o.metric_key AS "metricKey",
        o.value_number AS "valueNumber",
        o.value_text AS "valueText",
        o.observed_at AS "observedAt",
        o.provider_metadata AS "metadata",
        o.unit
      FROM scoped sc
      LEFT JOIN LATERAL (
        SELECT DISTINCT ON (
          metric_key,
          COALESCE(
            provider_metadata->>'mount',
            provider_metadata->>'mountpoint',
            provider_metadata->>'filesystem',
            provider_metadata->>'disk',
            ''
          )
        )
          metric_key, value_number, value_text,
          observed_at, provider_metadata, unit
        FROM observations
        WHERE managed_component_id = sc.id
          AND metric_key IN (
            'cpu_active_pct',
            'memory_used_pct',
            'disk_used_pct',
            'ec2_status_check_failed_max',
            'unhealthy_target_count_max',
            'operational_state'
          )
        ORDER BY
          metric_key,
          COALESCE(
            provider_metadata->>'mount',
            provider_metadata->>'mountpoint',
            provider_metadata->>'filesystem',
            provider_metadata->>'disk',
            ''
          ),
          observed_at DESC,
          id DESC
      ) o ON TRUE
      ORDER BY sc.name, o.metric_key
    `, [environmentId, serviceId]);

    const components = new Map<string, any>();
    const now = Date.now();

    for (const row of result.rows) {
      if (!components.has(row.componentId)) {
        components.set(row.componentId, {
          id: row.componentId,
          name: row.componentName,
          componentType: row.componentType,
          pipelineStage: row.pipelineStage,
          metrics: [],
        });
      }

      if (!row.metricKey) continue;

      const rawValue = row.valueNumber ?? row.valueText;
      const value = row.valueNumber !== null
        ? Number(row.valueNumber)
        : row.valueText;

      const observed = row.observedAt
        ? new Date(row.observedAt).getTime() : NaN;

      const ageSeconds = Number.isFinite(observed)
        ? Math.floor((now - observed) / 1000) : null;

      const recent = ageSeconds !== null &&
        ageSeconds >= -60 && ageSeconds <= 300;

      const metadata = row.metadata ?? {};
      const origin = [
        metadata.source, metadata.mode,
        metadata.dataset, metadata.provider,
      ].map((v: unknown) => String(v ?? '').toLowerCase()).join(' ');

      const simulated =
        metadata.simulation === true ||
        origin.includes('mock') ||
        origin.includes('botsv3') ||
        origin.includes('historical') ||
        origin.includes('replay');

      const evidence = !recent ? 'STALE_OR_HISTORICAL'
        : simulated ? 'RECENT_SIMULATION'
        : 'RECENT_SAMPLE';

      const mount =
        metadata.mount ?? metadata.mountpoint ??
        metadata.filesystem ?? metadata.disk ?? null;

      components.get(row.componentId).metrics.push({
        key: row.metricKey,
        name: metricNames[row.metricKey] ?? row.metricKey,
        value,
        unit: row.unit ?? null,
        mount,
        status: recent ? assess(row.metricKey, value) : 'UNKNOWN',
        evidence,
        observedAt: row.observedAt,
        ageSeconds,
      });
    }

    return {
      environmentId,
      serviceId,
      note: 'Old readings are evidence, not current health. RECENT_SAMPLE means recently recorded, not independently verified production telemetry.',
      components: [...components.values()],
    };
  }
}
