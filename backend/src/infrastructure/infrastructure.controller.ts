import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('infrastructure')
export class InfrastructureController {
  @Get('coverage')
  async coverage() {
    const result = await database.query(`
      SELECT DISTINCT
        c.id AS "customerId",
        c.name AS "customer",
        b.environment_id AS "environmentId",
        e.name AS "environment",
        b.service_id AS "serviceId",
        ms.name AS "service",
        mc.id AS "componentId",
        mc.name AS "componentName",
        mc.pipeline_stage AS "pipelineStage",
        finding.status AS "assuranceStatus"
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN managed_services ms ON ms.id = b.service_id
      LEFT JOIN baseline_items bi
        ON bi.baseline_id = b.id
        AND bi.component_id IS NOT NULL
      LEFT JOIN managed_components mc
        ON mc.id = bi.component_id
        AND mc.status = 'ACTIVE'
      LEFT JOIN LATERAL (
        SELECT latest.status
        FROM (
          SELECT DISTINCT ON (ar.check_type)
            ar.status,
            ar.check_type
          FROM assurance_results ar
          WHERE ar.environment_id = b.environment_id
            AND ar.service_id = b.service_id
            AND ar.managed_component_id = mc.id
            AND ar.check_type IN (
              'SOURCE_FRESHNESS',
              'COMPONENT_HEALTH',
              'CPU_UTILIZATION',
              'MEMORY_UTILIZATION',
              'DISK_UTILIZATION',
              'EC2_STATUS',
              'LB_TARGET_HEALTH'
            )
            AND ar.evaluated_at >= NOW() - INTERVAL '5 minutes'
          ORDER BY ar.check_type, ar.evaluated_at DESC, ar.id DESC
        ) latest
        ORDER BY
          CASE latest.status
            WHEN 'CRITICAL' THEN 4
            WHEN 'WARNING' THEN 3
            WHEN 'UNKNOWN' THEN 2
            WHEN 'HEALTHY' THEN 1
            ELSE 0
          END DESC
        LIMIT 1
      ) finding ON TRUE
      WHERE b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY c.name, b.environment_id, b.service_id, mc.id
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
            evaluatedCount: 0,
            healthyCount: 0,
            warningCount: 0,
            criticalCount: 0,
            unknownCount: 0,
            modelStatus: 'NOT_MODELED',
            monitoringStatus: 'UNKNOWN',
          })),
        });
      }

      if (!row.componentId) continue;

      const service = services.get(key);

      const stage = service.stages.find(
        (item: any) => item.stage === row.pipelineStage
      );

      if (!stage) continue;

      stage.componentCount++;
      stage.modelStatus = 'MODELED';

      if (!row.assuranceStatus) continue;

      stage.evaluatedCount++;

      if (row.assuranceStatus === 'HEALTHY') stage.healthyCount++;
      if (row.assuranceStatus === 'WARNING') stage.warningCount++;
      if (row.assuranceStatus === 'CRITICAL') stage.criticalCount++;
      if (row.assuranceStatus === 'UNKNOWN') stage.unknownCount++;
    }

    for (const service of services.values()) {
      for (const stage of service.stages) {
        stage.monitoringStatus =
          stage.componentCount === 0 ? 'NOT_MODELED'
          : stage.criticalCount > 0 ? 'CRITICAL'
          : stage.warningCount > 0 ? 'WARNING'
          : stage.unknownCount > 0 ||
            stage.evaluatedCount < stage.componentCount
            ? 'UNKNOWN'
          : 'HEALTHY';
      }
    }

    return {
      services: [...services.values()],
      note: 'Configuration coverage and monitoring health are separate. Unmeasured components remain UNKNOWN.',
    };
  }
}
