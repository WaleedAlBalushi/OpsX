import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('infrastructure')
export class InfrastructureController {
  @Get('coverage')
  async coverage() {
    const result = await database.query(`
      SELECT
        c.id AS "customerId",
        c.name AS "customer",
        e.id AS "environmentId",
        e.name AS "environment",
        s.id AS "serviceId",
        s.name AS "service",
        mc.pipeline_stage AS "pipelineStage",
        COUNT(DISTINCT mc.id)::int AS "componentCount"
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN managed_services s ON s.id = b.service_id
      LEFT JOIN baseline_items bi ON bi.baseline_id = b.id
      LEFT JOIN managed_components mc
        ON mc.id = bi.component_id
        AND mc.status = 'ACTIVE'
      WHERE b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      GROUP BY c.id, c.name, e.id, e.name, s.id, s.name,
               mc.pipeline_stage
      ORDER BY c.name, s.name
    `);

    const stages = [
      'SOURCE', 'COLLECTOR', 'TRANSPORT', 'SIEM', 'PROCESSING'
    ];

    const services = new Map<string, any>();

    for (const row of result.rows) {
      const key = `${row.environmentId}:${row.serviceId}`;

      if (!services.has(key)) {
        services.set(key, {
          customerId: row.customerId,
          customer: row.customer,
          environmentId: row.environmentId,
          environment: row.environment,
          serviceId: row.serviceId,
          service: row.service,
          stages: stages.map(stage => ({
            stage,
            componentCount: 0,
            modelStatus: 'NOT_MODELED',
          })),
        });
      }

      const item = services.get(key);
      const stage = item.stages.find(
        (s: any) => s.stage === row.pipelineStage
      );

      if (stage) {
        stage.componentCount = row.componentCount;
        stage.modelStatus = row.componentCount > 0
          ? 'MODELED'
          : 'NOT_MODELED';
      }
    }

    return {
      services: [...services.values()],
      note: 'MODELED indicates inventory configuration, not verified operational health.',
    };
  }
}
