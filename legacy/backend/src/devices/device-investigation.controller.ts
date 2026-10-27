import {
  Controller, Get, NotFoundException, Param, ParseUUIDPipe,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('device-investigation')
export class DeviceInvestigationController {
  @Get(':customerId/:deviceId')
  async find(
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    // A device must belong to this customer's active service baseline.
    const scope = await database.query(`
      SELECT DISTINCT ON (mc.id)
        mc.id, mc.name,
        mc.component_type AS "componentType",
        mc.pipeline_stage AS "pipelineStage",
        mc.metadata,
        e.name AS environment,
        ms.name AS service,
        b.environment_id AS "environmentId",
        b.service_id AS "serviceId"
      FROM managed_components mc
      JOIN baseline_items bi ON bi.component_id = mc.id
      JOIN service_baselines b ON b.id = bi.baseline_id
      JOIN environments e ON e.id = b.environment_id
      JOIN managed_services ms ON ms.id = b.service_id
      WHERE e.customer_id = $1
        AND mc.id = $2
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY mc.id, b.version DESC
    `, [customerId, deviceId]);

    if (!scope.rows.length) {
      throw new NotFoundException('Device not found in customer scope');
    }

    const device = scope.rows[0];

    const [findings, history, issues] = await Promise.all([
      database.query(`
        SELECT DISTINCT ON (ar.check_type, ar.rule_id)
          ar.id::text, ar.check_type AS "checkType",
          ar.status, ar.reason,
          ar.data_confidence AS confidence,
          ar.expected_snapshot AS expected,
          ar.actual_snapshot AS actual,
          ar.evaluated_at AS "evaluatedAt"
        FROM assurance_results ar
        WHERE ar.managed_component_id = $1
          AND ar.environment_id = $2
          AND ar.service_id = $3
        ORDER BY ar.check_type, ar.rule_id,
                 ar.evaluated_at DESC, ar.id DESC
      `, [deviceId, device.environmentId, device.serviceId]),

      // Bounded, recent numeric measurements only.
      // Separate disk mounts instead of combining unrelated disks.
      database.query(`
        WITH ranked AS (
          SELECT
            metric_key, value_number, unit, observed_at,
            provider_metadata,
            COALESCE(
              provider_metadata->>'mount',
              provider_metadata->>'mountpoint',
              provider_metadata->>'filesystem',
              ''
            ) AS mount,
            ROW_NUMBER() OVER (
              PARTITION BY metric_key,
                COALESCE(
                  provider_metadata->>'mount',
                  provider_metadata->>'mountpoint',
                  provider_metadata->>'filesystem',
                  ''
                )
              ORDER BY observed_at DESC, id DESC
            ) AS rn
          FROM observations
          WHERE managed_component_id = $1
            AND value_type = 'NUMBER'
            AND observed_at >= NOW() - INTERVAL '24 hours'
            AND metric_key IN (
              'cpu_active_pct',
              'memory_used_pct',
              'disk_used_pct',
              'ec2_status_check_failed_max',
              'unhealthy_target_count_max'
            )
        )
        SELECT
          metric_key AS "metricKey",
          value_number::float8 AS value,
          unit, mount,
          observed_at AS "observedAt",
          provider_metadata AS metadata
        FROM ranked
        WHERE rn <= 80
        ORDER BY metric_key, mount, observed_at
      `, [deviceId]),

      database.query(`
        SELECT id::text, state, severity, check_type AS "checkType",
               reason, opened_at AS "openedAt",
               last_seen_at AS "lastSeenAt"
        FROM customer_issues
        WHERE customer_id = $1
          AND component_id = $2
          AND environment_id = $3
          AND service_id = $4
        ORDER BY
          CASE WHEN state = 'OPEN' THEN 0 ELSE 1 END,
          last_seen_at DESC
        LIMIT 30
      `, [
        customerId, deviceId,
        device.environmentId, device.serviceId,
      ]),
    ]);

    return {
      device: {
        ...device,
        simulation: device.metadata?.simulation === true,
      },
      findings: findings.rows,
      history: history.rows,
      issues: issues.rows,
      note: 'Measurements may be simulated or historical replays. Recent recording does not establish production host health.',
    };
  }
}
