import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('service-incidents')
export class ServiceIncidentController {
  @Get(':environmentId/:serviceId')
  async getIncident(
    @Param('environmentId', ParseUUIDPipe) environmentId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
  ) {
    const scope = await database.query(`
      SELECT DISTINCT c.id, c.name
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      LIMIT 1
    `, [environmentId, serviceId]);

    if (!scope.rows.length) {
      throw new NotFoundException('Active customer service not found');
    }

    const customer = scope.rows[0];

    // Only queue assurance from the BOTSv3 simulator.
    const measurements = await database.query(`
      SELECT DISTINCT ON (ar.pipeline_stage)
        ar.pipeline_stage AS stage,
        ar.status,
        ar.reason,
        ar.actual_snapshot AS evidence,
        ar.evaluated_at AS "evaluatedAt"
      FROM assurance_results ar
      JOIN assurance_rules r ON r.id = ar.rule_id
      WHERE ar.customer_id = $1
        AND ar.environment_id = $2
        AND ar.service_id = $3
        AND r.rule_key = 'BOTSV3_PIPELINE_QUEUE'
        AND ar.pipeline_stage IN ('COLLECTOR','TRANSPORT')
      ORDER BY
        ar.pipeline_stage,
        ar.evaluated_at DESC,
        ar.id DESC
    `, [customer.id, environmentId, serviceId]);

    const tickets = await database.query(`
      SELECT
        ci.id::text,
        ci.state,
        ci.severity,
        ci.reason,
        ci.opened_at AS "openedAt",
        ci.resolved_at AS "resolvedAt",
        mc.pipeline_stage AS stage
      FROM customer_issues ci
      LEFT JOIN managed_components mc
        ON mc.id = ci.component_id
      WHERE ci.customer_id = $1
        AND ci.environment_id = $2
        AND ci.service_id = $3
        AND ci.check_type = 'PIPELINE_MONITORING'
      ORDER BY ci.last_seen_at DESC, ci.id DESC
      LIMIT 10
    `, [customer.id, environmentId, serviceId]);

    const history = await database.query(`
      SELECT
        ev.issue_id::text AS "ticketId",
        ev.event_type AS "eventType",
        ev.previous_state AS "previousState",
        ev.new_state AS "newState",
        ev.previous_severity AS "previousSeverity",
        ev.new_severity AS "newSeverity",
        ev.reason,
        ev.created_at AS "createdAt"
      FROM customer_issue_events ev
      JOIN customer_issues ci ON ci.id = ev.issue_id
      WHERE ci.customer_id = $1
        AND ci.environment_id = $2
        AND ci.service_id = $3
        AND ci.check_type = 'PIPELINE_MONITORING'
      ORDER BY ev.created_at DESC, ev.id DESC
      LIMIT 30
    `, [customer.id, environmentId, serviceId]);

    const now = Date.now();

    return {
      customer: customer.name,
      stages: measurements.rows.map(row => {
        const age = now - new Date(row.evaluatedAt).getTime();
        const fresh = age >= -60000 && age <= 180000;

        return {
          stage: row.stage,
          status: fresh ? row.status : 'UNKNOWN',
          freshness: fresh ? 'CURRENT' : 'STALE',
          recordedStatus: row.status,
          reason: row.reason,
          evidence: row.evidence,
          evaluatedAt: row.evaluatedAt,
        };
      }),
      tickets: tickets.rows,
      history: history.rows,
      note: 'BOTSv3 simulated delivery evidence; HEC delivery does not prove indexing.',
    };
  }
}
