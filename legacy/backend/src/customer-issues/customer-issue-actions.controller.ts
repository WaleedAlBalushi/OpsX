import {
  BadRequestException,Body,ConflictException,Controller,Param,ParseIntPipe,Patch,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('customer-issues')
export class CustomerIssueActionsController {
  private valid(value: unknown): string {
    if(typeof value!=='string'||value.trim().length<1||value.trim().length>80)
      throw new BadRequestException('A valid engineer name (1–80 characters) is required.');
    return value.trim();
  }

  @Patch(':id/acknowledge')
  async acknowledge(@Param('id',new ParseIntPipe()) id:number,@Body('operator') value:unknown) {
    const name=this.valid(value);
    const r=await database.query(`
      WITH updated AS (
        UPDATE customer_issues SET acknowledged_by=$2,acknowledged_at=NOW()
        WHERE id=$1 AND state='OPEN' AND acknowledged_at IS NULL
        RETURNING id,episode,severity
      ), audit AS (
        INSERT INTO customer_issue_events(issue_id,episode,event_type,
         previous_state,new_state,previous_severity,new_severity,reason)
        SELECT id,episode,'ACKNOWLEDGED','OPEN','OPEN',severity,severity,
          'Acknowledged by '||$2 FROM updated RETURNING issue_id
      ) SELECT issue_id::text AS id FROM audit
    `,[id,name]);
    if(!r.rowCount) throw new ConflictException('Issue missing, resolved or already acknowledged.');
    return {id:r.rows[0].id,acknowledgedBy:name};
  }

  @Patch(':id/assign')
  async assign(@Param('id',new ParseIntPipe()) id:number,@Body('assignee') value:unknown) {
    const name=this.valid(value);
    const r=await database.query(`
      WITH updated AS (
        UPDATE customer_issues SET assigned_to=$2
        WHERE id=$1 AND state='OPEN' AND assigned_to IS DISTINCT FROM $2
        RETURNING id,episode,severity
      ), audit AS (
        INSERT INTO customer_issue_events(issue_id,episode,event_type,
         previous_state,new_state,previous_severity,new_severity,reason)
        SELECT id,episode,'ASSIGNED','OPEN','OPEN',severity,severity,
          'Assigned to '||$2 FROM updated RETURNING issue_id
      ) SELECT issue_id::text AS id FROM audit
    `,[id,name]);
    if(!r.rowCount) throw new ConflictException('Issue missing, resolved or unchanged.');
    return {id:r.rows[0].id,assignedTo:name};
  }
}
