import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('simulation-lab')
export class SimulationLabController {
  @Get()
  async overview() {
    const [scopes, history] = await Promise.all([
      database.query(`
        SELECT DISTINCT
          c.id AS "customerId",
          c.name AS customer,
          e.id AS "environmentId",
          e.name AS environment,
          ms.id AS "serviceId",
          ms.name AS service
        FROM service_baselines b
        JOIN environments e ON e.id = b.environment_id
        JOIN customers c ON c.id = e.customer_id
        JOIN managed_services ms ON ms.id = b.service_id
        JOIN baseline_items bi ON bi.baseline_id = b.id
        JOIN managed_components mc ON mc.id = bi.component_id
        WHERE b.status = 'ACTIVE'
          AND c.status = 'ACTIVE'
          AND (b.effective_from IS NULL OR b.effective_from <= NOW())
          AND (b.effective_to IS NULL OR b.effective_to > NOW())
          AND mc.metadata->>'simulation' = 'true'
          AND mc.metadata->>'logicalOnly' = 'true'
          AND mc.pipeline_stage IN ('COLLECTOR', 'TRANSPORT')
        ORDER BY c.name, e.name, ms.name
      `),

      database.query(`
        SELECT DISTINCT ON (
          ar.customer_id,
          ar.environment_id,
          ar.service_id,
          ar.pipeline_stage,
          FLOOR(EXTRACT(EPOCH FROM ar.evaluated_at) / 300)
        )
          ar.customer_id AS "customerId",
          ar.environment_id AS "environmentId",
          ar.service_id AS "serviceId",
          ar.pipeline_stage AS stage,
          ar.status,
          ar.actual_snapshot AS evidence,
          ar.evaluated_at AS "evaluatedAt"
        FROM assurance_results ar
        JOIN assurance_rules r ON r.id = ar.rule_id
        WHERE r.rule_key = 'BOTSV3_PIPELINE_QUEUE'
          AND ar.pipeline_stage IN ('COLLECTOR', 'TRANSPORT')
          AND ar.evaluated_at >= NOW() - INTERVAL '6 hours'
          AND ar.evaluated_at <= NOW() + INTERVAL '1 minute'
        ORDER BY
          ar.customer_id,
          ar.environment_id,
          ar.service_id,
          ar.pipeline_stage,
          FLOOR(EXTRACT(EPOCH FROM ar.evaluated_at) / 300),
          ar.evaluated_at DESC,
          ar.id DESC
      `),
    ]);

    return {
      mode: 'SIMULATION',
      dataset: 'BOTSv3',
      rangeHours: 6,
      sampledEveryMinutes: 5,
      collectedAt: new Date().toISOString(),
      scopes: scopes.rows,
      samples: history.rows,
      note: 'Collector and transport are simulated queue stages. HEC delivery does not independently verify Splunk indexing.',
    };
  }
}
