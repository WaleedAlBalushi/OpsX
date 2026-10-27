import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('internal-infrastructure/assurance')
export class InternalAssuranceController {
  @Get()
  async findAll() {
    const result = await database.query(`
      SELECT
        r.asset_key AS "assetId",
        a.name AS "assetName",
        r.check_type AS "checkType",
        r.status,
        r.reason,
        r.actual_value AS "actualValue",
        r.unit,
        r.observed_at AS "observedAt",
        r.evaluated_at AS "evaluatedAt",
        r.status_since AS "statusSince"
      FROM internal_assurance_results r
      JOIN internal_assets a ON a.asset_key = r.asset_key
      ORDER BY
        CASE r.status
          WHEN 'CRITICAL' THEN 0
          WHEN 'WARNING' THEN 1
          WHEN 'UNKNOWN' THEN 2
          ELSE 3
        END,
        a.name, r.check_type
    `);

    return {
      summary: {
        critical: result.rows.filter(r => r.status === 'CRITICAL').length,
        warning: result.rows.filter(r => r.status === 'WARNING').length,
        unknown: result.rows.filter(r => r.status === 'UNKNOWN').length,
        healthy: result.rows.filter(r => r.status === 'HEALTHY').length,
      },
      findings: result.rows,
    };
  }
}
