import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Param,
  ParseIntPipe,
  Patch,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('internal-infrastructure/issues')
export class InternalIssueActionsController {
  private validate(value: unknown): string {
    if (
      typeof value !== 'string' ||
      value.trim().length === 0 ||
      value.trim().length > 80
    ) {
      throw new BadRequestException('A valid operator name is required.');
    }

    return value.trim();
  }

  @Patch(':id/acknowledge')
  async acknowledge(
    @Param('id', ParseIntPipe) id: number,
    @Body('operator') operator: unknown,
  ) {
    const name = this.validate(operator);

    const result = await database.query(`
      WITH updated AS (
        UPDATE internal_issues
        SET acknowledged_by = $2,
            acknowledged_at = NOW()
        WHERE id = $1
          AND state = 'OPEN'
          AND acknowledged_at IS NULL
        RETURNING id, episode, severity
      ),
      audit AS (
        INSERT INTO internal_issue_events (
          issue_id, episode, event_type,
          previous_state, new_state,
          previous_severity, new_severity, reason
        )
        SELECT
          id, episode, 'ACKNOWLEDGED',
          'OPEN', 'OPEN', severity, severity,
          'Acknowledged by ' || $2
        FROM updated
        RETURNING issue_id
      )
      SELECT issue_id::text AS id FROM audit
    `, [id, name]);

    if (!result.rowCount) {
      throw new ConflictException(
        'Ticket is not open, already acknowledged, or does not exist.',
      );
    }

    return { id: result.rows[0].id, acknowledgedBy: name };
  }

  @Patch(':id/assign')
  async assign(
    @Param('id', ParseIntPipe) id: number,
    @Body('assignee') assignee: unknown,
  ) {
    const name = this.validate(assignee);

    const result = await database.query(`
      WITH updated AS (
        UPDATE internal_issues
        SET assigned_to = $2
        WHERE id = $1
          AND state = 'OPEN'
          AND assigned_to IS DISTINCT FROM $2
        RETURNING id, episode, severity
      ),
      audit AS (
        INSERT INTO internal_issue_events (
          issue_id, episode, event_type,
          previous_state, new_state,
          previous_severity, new_severity, reason
        )
        SELECT
          id, episode, 'ASSIGNED',
          'OPEN', 'OPEN', severity, severity,
          'Assigned to ' || $2
        FROM updated
        RETURNING issue_id
      )
      SELECT issue_id::text AS id FROM audit
    `, [id, name]);

    if (!result.rowCount) {
      throw new ConflictException(
        'Ticket is not open, already assigned to this operator, or does not exist.',
      );
    }

    return { id: result.rows[0].id, assignedTo: name };
  }
}
