import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
} from '@nestjs/common';

import { database } from '../persistence/database';

@Controller('customer-issues')
export class CustomerIssueController {
  @Get()
  async list() {
    const result = await database.query(`
      SELECT
        i.id::text AS id,
        i.customer_id AS "customerId",
        i.environment_id AS "environmentId",
        i.service_id AS "serviceId",
        i.component_id AS "componentId",
        c.name AS customer,
        e.name AS environment,
        s.name AS service,
        mc.name AS component,
        i.check_type AS "checkType",
        i.state,
        i.severity,
        i.confidence,
        i.reason,
        i.acknowledged_at AS "acknowledgedAt",
        i.acknowledged_by AS "acknowledgedBy",
        i.assigned_to AS "assignedTo",
        i.episode,
        i.opened_at AS "openedAt",
        i.last_seen_at AS "lastSeenAt",
        i.resolved_at AS "resolvedAt"
      FROM customer_issues i
      JOIN customers c ON c.id = i.customer_id
      LEFT JOIN environments e ON e.id = i.environment_id
      LEFT JOIN managed_services s ON s.id = i.service_id
      LEFT JOIN managed_components mc ON mc.id = i.component_id
      ORDER BY
        CASE WHEN i.state = 'OPEN' THEN 0 ELSE 1 END,
        CASE WHEN i.severity = 'CRITICAL' THEN 0 ELSE 1 END,
        i.last_seen_at DESC
      LIMIT 200
    `);

    const issues = result.rows;

    return {
      summary: {
        open: issues.filter(i => i.state === 'OPEN').length,
        critical: issues.filter(i =>
          i.state === 'OPEN' && i.severity === 'CRITICAL'
        ).length,
        warning: issues.filter(i =>
          i.state === 'OPEN' && i.severity === 'WARNING'
        ).length,
        resolved: issues.filter(i => i.state === 'RESOLVED').length,
      },
      issues,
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
      FROM customer_issue_events
      WHERE issue_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 200
    `, [id]);

    return result.rows;
  }
}
