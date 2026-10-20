import {
  Controller, Get, Param, ParseUUIDPipe,
} from '@nestjs/common';
import { database } from '../persistence/database';

type Status = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

function assess(
  value: number | null,
  warning: number,
  critical: number,
): Status {
  if (value === null || !Number.isFinite(value))
    return 'UNKNOWN';

  if (value >= critical) return 'CRITICAL';
  if (value >= warning) return 'WARNING';
  return 'HEALTHY';
}

@Controller('real-servers')
export class RealServersController {
  @Get()
  async list() {
    const result = await database.query(`
      SELECT
        s.id::text,
        s.server_key AS "serverKey",
        s.hostname,
        s.display_name AS "displayName",
        s.platform,
        s.scope,
        s.collector_type AS "collectorType",
        c.name AS customer,
        e.name AS environment,

        s.cpu_warning AS "cpuWarning",
        s.cpu_critical AS "cpuCritical",
        s.memory_warning AS "memoryWarning",
        s.memory_critical AS "memoryCritical",
        s.disk_warning AS "diskWarning",
        s.disk_critical AS "diskCritical",

        sample.observed_at AS "observedAt",
        sample.cpu_pct AS "cpuPct",
        sample.memory_pct AS "memoryPct",
        sample.disk_pct AS "diskPct",
        sample.uptime_seconds AS "uptimeSeconds",
        sample.evidence_source AS "evidenceSource"

      FROM monitored_servers s
      LEFT JOIN customers c ON c.id = s.customer_id
      LEFT JOIN environments e ON e.id = s.environment_id

      LEFT JOIN LATERAL (
        SELECT *
        FROM monitored_server_samples
        WHERE server_id = s.id
        ORDER BY observed_at DESC, id DESC
        LIMIT 1
      ) sample ON TRUE

      WHERE s.enabled = TRUE
      ORDER BY s.scope, c.name NULLS LAST, s.display_name
    `);

    const now = Date.now();

    const servers = result.rows.map(row => {
      const observed = row.observedAt
        ? new Date(row.observedAt).getTime()
        : NaN;

      const ageSeconds = Number.isFinite(observed)
        ? Math.round((now - observed) / 1000)
        : null;

      const fresh = ageSeconds !== null &&
        ageSeconds >= -60 &&
        ageSeconds <= 180;

      const cpu = row.cpuPct === null
        ? null : Number(row.cpuPct);

      const memory = row.memoryPct === null
        ? null : Number(row.memoryPct);

      const disk = row.diskPct === null
        ? null : Number(row.diskPct);

      const checks = {
        cpu: fresh
          ? assess(cpu, Number(row.cpuWarning), Number(row.cpuCritical))
          : 'UNKNOWN',
        memory: fresh
          ? assess(memory, Number(row.memoryWarning), Number(row.memoryCritical))
          : 'UNKNOWN',
        disk: fresh
          ? assess(disk, Number(row.diskWarning), Number(row.diskCritical))
          : 'UNKNOWN',
      };

      const statuses = Object.values(checks);

      const status = !row.observedAt
        ? 'UNKNOWN'
        : !fresh
          ? 'STALE'
          : statuses.includes('CRITICAL')
            ? 'CRITICAL'
            : statuses.includes('WARNING')
              ? 'WARNING'
              : statuses.includes('UNKNOWN')
                ? 'UNKNOWN'
                : 'HEALTHY';

      return {
        id: row.id,
        serverKey: row.serverKey,
        hostname: row.hostname,
        displayName: row.displayName,
        platform: row.platform,
        scope: row.scope,
        customer: row.customer,
        environment: row.environment,
        collectorType: row.collectorType,

        status,
        checks,
        cpuPct: fresh ? cpu : null,
        memoryPct: fresh ? memory : null,
        diskPct: fresh ? disk : null,

        uptimeSeconds: fresh && row.uptimeSeconds !== null
          ? Number(row.uptimeSeconds)
          : null,

        lastMeasuredValues: { cpu, memory, disk },
        observedAt: row.observedAt,
        ageSeconds,
        evidenceSource: row.evidenceSource,

        collectionState: !row.observedAt
          ? 'NEVER_REPORTED'
          : fresh
            ? 'REPORTING'
            : 'STALE',

        note: 'Fresh Linux host measurements indicate that the collector ' +
          'is reporting. Stale evidence does not independently prove ' +
          'that the server is powered off.',
      };
    });

    return {
      summary: {
        total: servers.length,
        healthy: servers.filter(s => s.status === 'HEALTHY').length,
        warning: servers.filter(s => s.status === 'WARNING').length,
        critical: servers.filter(s => s.status === 'CRITICAL').length,
        stale: servers.filter(s => s.status === 'STALE').length,
        unknown: servers.filter(s => s.status === 'UNKNOWN').length,
      },
      servers,
      note: 'LAB hosts are monitored Linux environments, not customer ' +
        'production assets. OpsX Docker infrastructure is separate.',
    };
  }

  @Get(':id/history')
  async history(@Param('id', ParseUUIDPipe) id: string) {
    const result = await database.query(`
      SELECT *
      FROM (
        SELECT
          observed_at AS "observedAt",
          cpu_pct::float8 AS "cpuPct",
          memory_pct::float8 AS "memoryPct",
          disk_pct::float8 AS "diskPct",
          uptime_seconds::float8 AS "uptimeSeconds"
        FROM monitored_server_samples
        WHERE server_id = $1
          AND observed_at >= NOW() - INTERVAL '6 hours'
        ORDER BY observed_at DESC, id DESC
        LIMIT 360
      ) history
      ORDER BY "observedAt"
    `, [id]);

    return {
      serverId: id,
      rangeHours: 6,
      samples: result.rows,
    };
  }
}
