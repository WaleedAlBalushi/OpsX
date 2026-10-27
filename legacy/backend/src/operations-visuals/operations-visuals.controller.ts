import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('operations-visuals')
export class OperationsVisualsController {
  @Get('infrastructure-history')
  async infrastructureHistory() {
    const result = await database.query(`
      WITH ranked AS (
        SELECT
          s.*,
          ROW_NUMBER() OVER (
            PARTITION BY
              s.asset_key,
              FLOOR(EXTRACT(EPOCH FROM s.observed_at) / 300)
            ORDER BY s.observed_at DESC, s.id DESC
          ) AS rn
        FROM internal_asset_samples s
        WHERE s.observed_at >= NOW() - INTERVAL '6 hours'
      )
      SELECT
        a.asset_key AS "assetId",
        a.name,
        s.observed_at AS "observedAt",
        s.cpu_pct::float8 AS "cpuPct",
        CASE
          WHEN s.memory_limit_bytes > 0
            AND s.memory_used_bytes IS NOT NULL
          THEN ROUND(
            s.memory_used_bytes::numeric
            / s.memory_limit_bytes * 100, 2
          )::float8
          ELSE NULL
        END AS "memoryPct",
        s.running,
        s.health_status AS "healthStatus"
      FROM ranked s
      JOIN internal_assets a ON a.asset_key = s.asset_key
      WHERE s.rn = 1
      ORDER BY a.name, s.observed_at
    `);

    return {
      rangeHours: 6,
      sampling: 'Latest recorded sample per five-minute bucket',
      source: 'OPSX_INTERNAL_DOCKER_MONITOR',
      samples: result.rows,
    };
  }
}
