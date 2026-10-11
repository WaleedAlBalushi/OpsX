import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('internal-infrastructure')
export class InternalInfrastructureController {
  @Get()
  async findAll() {
    const result = await database.query(`
      SELECT
        a.asset_key AS "id",
        a.name,
        a.asset_type AS "assetType",
        a.platform,
        a.environment,
        s.observed_at AS "observedAt",
        s.running,
        s.health_status AS "healthStatus",
        s.cpu_pct AS "cpuPct",
        s.memory_used_bytes AS "memoryUsedBytes",
        s.memory_limit_bytes AS "memoryLimitBytes"
      FROM internal_assets a
      LEFT JOIN LATERAL (
        SELECT *
        FROM internal_asset_samples
        WHERE asset_key = a.asset_key
        ORDER BY observed_at DESC, id DESC
        LIMIT 1
      ) s ON TRUE
      ORDER BY a.name
    `);

    const assets = result.rows.map(row => {
      const ageSeconds = row.observedAt
        ? Math.max(0, Math.floor(
            (Date.now() - new Date(row.observedAt).getTime()) / 1000
          ))
        : null;

      let status = 'UNKNOWN';

      if (ageSeconds !== null && ageSeconds > 180) {
        status = 'STALE';
      } else if (row.running === false) {
        status = 'DOWN';
      } else if (row.running === true) {
        if (row.healthStatus === 'HEALTHY') {
          status = 'HEALTHY';
        } else if (row.healthStatus === 'UNHEALTHY') {
          status = 'CRITICAL';
        } else if (row.healthStatus === 'NO_HEALTHCHECK') {
          status = 'RUNNING_UNVERIFIED';
        } else {
          status = 'UNKNOWN';
        }
      }

      const memoryUsed = row.memoryUsedBytes === null
        ? null : Number(row.memoryUsedBytes);

      const memoryLimit = row.memoryLimitBytes === null
        ? null : Number(row.memoryLimitBytes);

      return {
        id: row.id,
        name: row.name,
        assetType: row.assetType,
        platform: row.platform,
        environment: row.environment,
        status,
        running: row.running,
        dockerHealth: row.healthStatus,
        cpuPct: row.cpuPct === null ? null : Number(row.cpuPct),
        memoryUsedBytes: memoryUsed,
        memoryLimitBytes: memoryLimit,
        memoryPct: memoryUsed !== null && memoryLimit
          ? Math.round(memoryUsed / memoryLimit * 1000) / 10
          : null,
        observedAt: row.observedAt,
        ageSeconds,
      };
    });

    return {
      summary: {
        total: assets.length,
        healthy: assets.filter(a => a.status === 'HEALTHY').length,
        unverified: assets.filter(a => a.status === 'RUNNING_UNVERIFIED').length,
        critical: assets.filter(a =>
          a.status === 'CRITICAL' || a.status === 'DOWN'
        ).length,
        stale: assets.filter(a => a.status === 'STALE').length,
      },
      assets,
    };
  }
}
