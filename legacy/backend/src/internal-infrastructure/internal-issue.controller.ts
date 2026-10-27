import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('internal-infrastructure/issues')
export class InternalIssueController {
  @Get()
  async findAll() {
    const result = await database.query(`
      SELECT
        i.id::text AS id,
        i.asset_key AS "assetId",
        a.name AS "assetName",
        i.check_type AS "checkType",
        i.state,
        i.severity,
        i.reason,
        i.episode,
        i.acknowledged_by AS "acknowledgedBy",
        i.acknowledged_at AS "acknowledgedAt",
        i.assigned_to AS "assignedTo",
        i.opened_at AS "openedAt",
        i.last_seen_at AS "lastSeenAt",
        i.resolved_at AS "resolvedAt"
      FROM internal_issues i
      JOIN internal_assets a ON a.asset_key = i.asset_key
      ORDER BY
        CASE WHEN i.state = 'OPEN' THEN 0 ELSE 1 END,
        CASE WHEN i.severity = 'CRITICAL' THEN 0 ELSE 1 END,
        i.last_seen_at DESC
      LIMIT 200
    `);

    return {
      summary: {
        open: result.rows.filter(i => i.state === 'OPEN').length,
        critical: result.rows.filter(i =>
          i.state === 'OPEN' && i.severity === 'CRITICAL'
        ).length,
        warning: result.rows.filter(i =>
          i.state === 'OPEN' && i.severity === 'WARNING'
        ).length,
        resolved: result.rows.filter(i => i.state === 'RESOLVED').length,
      },
      issues: result.rows,
    };
  }

  @Get(':id/history')
  async history(@Param('id', ParseIntPipe) id: number) {
    const result = await database.query(`
      SELECT
        id::text,
        episode,
        event_type AS "eventType",
        previous_state AS "previousState",
        new_state AS "newState",
        previous_severity AS "previousSeverity",
        new_severity AS "newSeverity",
        reason,
        created_at AS "createdAt"
      FROM internal_issue_events
      WHERE issue_id = $1
      ORDER BY created_at DESC, id DESC
    `, [id]);

    return result.rows;
  }
}
