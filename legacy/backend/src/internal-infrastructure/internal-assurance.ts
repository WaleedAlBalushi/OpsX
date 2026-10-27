import { database } from '../persistence/database';

type Status = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

interface Check {
  type: string;
  status: Status;
  reason: string;
  value: number | null;
  unit: string | null;
}

function threshold(
  type: string,
  value: number | null,
  warning: number,
  critical: number,
  unit: string,
): Check {
  if (value === null || !Number.isFinite(value)) {
    return {
      type, status: 'UNKNOWN',
      reason: 'No measurement available.',
      value: null, unit,
    };
  }

  const status: Status =
    value >= critical ? 'CRITICAL' :
    value >= warning ? 'WARNING' : 'HEALTHY';

  return {
    type, status, value, unit,
    reason: `${type}: ${value.toFixed(1)}${unit}. Warning: ${warning}${unit}; Critical: ${critical}${unit}.`,
  };
}

export async function runInternalAssurance() {
  const result = await database.query(`
    SELECT
      a.asset_key,
      s.observed_at,
      s.running,
      s.health_status,
      s.cpu_pct,
      s.memory_used_bytes,
      s.memory_limit_bytes
    FROM internal_assets a
    LEFT JOIN LATERAL (
      SELECT *
      FROM internal_asset_samples
      WHERE asset_key = a.asset_key
      ORDER BY observed_at DESC, id DESC
      LIMIT 1
    ) s ON TRUE
  `);

  const counts: Record<Status, number> = {
    HEALTHY: 0, WARNING: 0, CRITICAL: 0, UNKNOWN: 0,
  };

  for (const asset of result.rows) {
    const age = asset.observed_at
      ? Math.max(0, (Date.now() - new Date(asset.observed_at).getTime()) / 1000)
      : null;

    const fresh = age !== null && age <= 180;

    const freshness: Check = {
      type: 'MONITORING_FRESHNESS',
      status: age === null ? 'UNKNOWN'
        : age > 180 ? 'CRITICAL'
        : age > 120 ? 'WARNING' : 'HEALTHY',
      reason: age === null
        ? 'No monitoring sample recorded.'
        : `Latest monitoring sample is ${Math.round(age)} seconds old.`,
      value: age,
      unit: 'seconds',
    };

    const availability: Check = {
      type: 'AVAILABILITY',
      status: !fresh ? 'UNKNOWN'
        : asset.running === true ? 'HEALTHY' : 'CRITICAL',
      reason: !fresh
        ? 'Cannot verify availability using stale or missing data.'
        : asset.running ? 'Container is running.' : 'Container is stopped.',
      value: fresh ? (asset.running ? 1 : 0) : null,
      unit: null,
    };

    const health: Check = {
      type: 'DOCKER_HEALTH',
      status: !fresh || !asset.running ? 'UNKNOWN'
        : asset.health_status === 'HEALTHY' ? 'HEALTHY'
        : asset.health_status === 'UNHEALTHY' ? 'CRITICAL'
        : asset.health_status === 'STARTING' ? 'WARNING'
        : 'UNKNOWN',
      reason: !fresh ? 'Monitoring data is not fresh.'
        : !asset.running ? 'Container is not running.'
        : asset.health_status === 'NO_HEALTHCHECK'
          ? 'No Docker health check is configured.'
          : `Docker health: ${asset.health_status ?? 'unavailable'}.`,
      value: null,
      unit: null,
    };

    const cpu = threshold(
      'CPU_UTILIZATION',
      fresh && asset.running && asset.cpu_pct !== null
        ? Number(asset.cpu_pct) : null,
      70, 90, '%',
    );

    const ram = threshold(
      'MEMORY_UTILIZATION',
      fresh && asset.running &&
      asset.memory_used_bytes !== null &&
      Number(asset.memory_limit_bytes) > 0
        ? Number(asset.memory_used_bytes) /
          Number(asset.memory_limit_bytes) * 100
        : null,
      80, 90, '%',
    );

    const checks = [freshness, availability, health, cpu, ram];

    for (const check of checks) {
      await database.query(`
        INSERT INTO internal_assurance_results (
          asset_key, check_type, status, reason,
          actual_value, unit, observed_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (asset_key, check_type)
        DO UPDATE SET
          status = EXCLUDED.status,
          reason = EXCLUDED.reason,
          actual_value = EXCLUDED.actual_value,
          unit = EXCLUDED.unit,
          observed_at = EXCLUDED.observed_at,
          evaluated_at = NOW(),
          status_since = CASE
            WHEN internal_assurance_results.status IS DISTINCT FROM EXCLUDED.status
            THEN NOW()
            ELSE internal_assurance_results.status_since
          END
      `, [
        asset.asset_key, check.type, check.status,
        check.reason, check.value, check.unit,
        asset.observed_at,
      ]);

      counts[check.status]++;
    }
  }

  console.log('Internal infrastructure assurance:', counts);
}
