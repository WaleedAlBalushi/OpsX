import {
  BadRequestException,Body,Controller,Get,NotFoundException,
  Param,ParseIntPipe,Post,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('customer-issues/:id/notes')
export class CustomerIssueNotesController {
  @Get()
  async list(@Param('id',new ParseIntPipe()) id:number) {
    const r=await database.query(`
      SELECT id::text,author,content,created_at AS "createdAt"
      FROM customer_issue_notes WHERE issue_id=$1
      ORDER BY created_at DESC,id DESC LIMIT 100
    `,[id]);
    return {notes:r.rows};
  }

  @Post()
  async add(@Param('id',new ParseIntPipe()) id:number,
    @Body('author') author:unknown,@Body('content') content:unknown) {
    if(typeof author!=='string'||!author.trim()||author.trim().length>80)
      throw new BadRequestException('Invalid author.');
    if(typeof content!=='string'||!content.trim()||content.trim().length>2000)
      throw new BadRequestException('Note must contain 1–2000 characters.');
    const client=await database.connect();
    try {
      await client.query('BEGIN');
      const issue=await client.query(
        'SELECT id,episode,state,severity FROM customer_issues WHERE id=$1 FOR UPDATE',[id]);
      if(!issue.rows.length) throw new NotFoundException('Customer issue not found.');
      const saved=await client.query(`
        INSERT INTO customer_issue_notes(issue_id,author,content) VALUES($1,$2,$3)
        RETURNING id::text,author,content,created_at AS "createdAt"
      `,[id,author.trim(),content.trim()]);
      const i=issue.rows[0];
      await client.query(`
        INSERT INTO customer_issue_events(issue_id,episode,event_type,
         previous_state,new_state,previous_severity,new_severity,reason)
        VALUES($1,$2,'NOTE_ADDED',$3,$3,$4,$4,$5)
      `,[id,i.episode,i.state,i.severity,
        `Investigation note #${saved.rows[0].id} added by ${author.trim()}`]);
      await client.query('COMMIT');
      return saved.rows[0];
    } catch(e) {await client.query('ROLLBACK');throw e;}
    finally {client.release();}
  }
}
