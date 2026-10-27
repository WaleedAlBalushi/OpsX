import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('internal-infrastructure/issues/:id/notes')
export class InternalIssueNotesController {
  @Get()
  async list(@Param('id', ParseIntPipe) id: number) {
    const result = await database.query(`
      SELECT
        n.id::text AS id,
        n.author,
        n.content,
        n.created_at AS "createdAt"
      FROM internal_issue_notes n
      WHERE n.issue_id = $1
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT 100
    `, [id]);

    return { notes: result.rows };
  }

  @Post()
  async add(
    @Param('id', ParseIntPipe) id: number,
    @Body('author') rawAuthor: unknown,
    @Body('content') rawContent: unknown,
  ) {
    if (
      typeof rawAuthor !== 'string' ||
      !rawAuthor.trim() ||
      rawAuthor.trim().length > 80
    ) {
      throw new BadRequestException('Invalid author.');
    }

    if (
      typeof rawContent !== 'string' ||
      !rawContent.trim() ||
      rawContent.trim().length > 2000
    ) {
      throw new BadRequestException('Note must contain 1–2000 characters.');
    }

    const author = rawAuthor.trim();
    const content = rawContent.trim();
    const client = await database.connect();

    try {
      await client.query('BEGIN');

      const issueResult = await client.query(`
        SELECT id, episode, state, severity
        FROM internal_issues
        WHERE id = $1
        FOR UPDATE
      `, [id]);

      if (!issueResult.rows.length) {
        throw new NotFoundException('Ticket not found.');
      }

      const issue = issueResult.rows[0];

      const saved = await client.query(`
        INSERT INTO internal_issue_notes (issue_id, author, content)
        VALUES ($1, $2, $3)
        RETURNING id::text, author, content,
                  created_at AS "createdAt"
      `, [id, author, content]);

      await client.query(`
        INSERT INTO internal_issue_events (
          issue_id, episode, event_type,
          previous_state, new_state,
          previous_severity, new_severity, reason
        )
        VALUES ($1, $2, 'NOTE_ADDED', $3, $3, $4, $4, $5)
      `, [
        id,
        issue.episode,
        issue.state,
        issue.severity,
        `Investigation note #${saved.rows[0].id} added by ${author}`,
      ]);

      await client.query('COMMIT');
      return saved.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
