import {
  Controller, Get, NotFoundException, Param, ParseUUIDPipe,
} from '@nestjs/common';
import { database } from '../persistence/database';

const stages = [
  'SOURCE', 'COLLECTOR', 'TRANSPORT', 'SIEM', 'PROCESSING',
];

const checks = [
  'PROCESSING_DIAGNOSTIC',
  'PIPELINE_MONITORING',
  'SOURCE_FRESHNESS',
  'COMPONENT_HEALTH',
  'CPU_UTILIZATION',
  'MEMORY_UTILIZATION',
  'DISK_UTILIZATION',
  'EC2_STATUS',
  'LB_TARGET_HEALTH',
];

function rollup(values: string[]) {
  if (!values.length) return 'UNKNOWN';
  if (values.includes('CRITICAL')) return 'CRITICAL';
  if (values.includes('WARNING')) return 'WARNING';
  if (values.includes('UNKNOWN')) return 'UNKNOWN';
  return 'HEALTHY';
}

@Controller('service-delivery')
export class ServiceDeliveryController {
  @Get(':environmentId/:serviceId')
  async get(
    @Param('environmentId', new ParseUUIDPipe())
    environmentId: string,
    @Param('serviceId', new ParseUUIDPipe())
    serviceId: string,
  ) {
    const scope = await database.query(`
      SELECT
        c.name AS customer,
        e.name AS environment,
        ms.name AS service
      FROM service_environments se
      JOIN environments e ON e.id = se.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN managed_services ms ON ms.id = se.service_id
      WHERE se.environment_id = $1
        AND se.service_id = $2
        AND c.status = 'ACTIVE'
      LIMIT 1
    `, [environmentId, serviceId]);

    if (!scope.rows.length) {
      throw new NotFoundException('Active service scope not found.');
    }

    const result = await database.query(`
      SELECT DISTINCT ON (mc.id, bi.item_type)
        mc.id AS "componentId",
        mc.name AS "componentName",
        mc.pipeline_stage AS "stage",
        mc.metadata AS "componentMetadata",
        bi.item_type AS "checkType",
        f.status,
        f.reason,
        f.data_confidence AS confidence,
        f.observed_at AS "observedAt",
        f.evaluated_at AS "evaluatedAt"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN managed_components mc ON mc.id = bi.component_id
      LEFT JOIN LATERAL (
        SELECT
          ar.status, ar.reason, ar.data_confidence,
          ar.observed_at, ar.evaluated_at
        FROM assurance_results ar
        WHERE ar.environment_id = b.environment_id
          AND ar.service_id = b.service_id
          AND ar.managed_component_id = mc.id
          AND ar.check_type = bi.item_type
          AND ar.evaluated_at >= NOW() - INTERVAL '5 minutes'
        ORDER BY ar.evaluated_at DESC, ar.id DESC
        LIMIT 1
      ) f ON TRUE
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND mc.status = 'ACTIVE'
        AND bi.required = TRUE
        AND bi.item_type = ANY($3::text[])
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY mc.id, bi.item_type, b.version DESC
    `, [environmentId, serviceId, checks]);

    const now = Date.now();

    const pipeline = stages.map(stage => {
      const rows = result.rows.filter(row => row.stage === stage);
      const components = new Set(rows.map(row => row.componentId));

      const evaluations = rows.map(row => {
        const observed = row.observedAt
          ? new Date(row.observedAt).getTime()
          : NaN;

        const age = now - observed;
        const fresh = Number.isFinite(age)
          && age >= -60000 && age <= 300000;

        return {
          component: row.componentName,
          checkType: row.checkType,
          status: fresh ? (row.status ?? 'UNKNOWN') : 'UNKNOWN',
          reason: !fresh
            ? 'No fresh measurement supporting current health.'
            : row.reason ?? 'No evaluation available.',
          confidence: fresh ? row.confidence : 'UNAVAILABLE',
          simulation: row.componentMetadata?.simulation === true,
          observedAt: row.observedAt,
        };
      });

      return {
        stage,
        modeled: components.size > 0,
        componentCount: components.size,
        status: rollup(evaluations.map(e => e.status)),
        evaluations,
      };
    });


    // Latest service-level ingestion estimate.
    // Kept separate from infrastructure stages.
    const serviceResults = await database.query(`
      SELECT DISTINCT ON (ar.check_type)
        ar.check_type AS "checkType",
        ar.status,
        ar.data_confidence AS confidence,
        ar.reason,
        ar.actual_snapshot AS actual,
        ar.evaluated_at AS "evaluatedAt"
      FROM assurance_results ar
      WHERE ar.environment_id = $1
        AND ar.service_id = $2
        AND ar.managed_component_id IS NULL
        AND ar.check_type = 'INGESTION_ESTIMATE'
      ORDER BY ar.check_type, ar.evaluated_at DESC, ar.id DESC
    `, [environmentId, serviceId]);

    const serviceChecks = serviceResults.rows.map(row => {
      const age = now - new Date(row.evaluatedAt).getTime();

      const fresh = Number.isFinite(age) &&
        age >= -60000 && age <= 300000;

      return {
        checkType: row.checkType,
        status: fresh ? row.status : 'UNKNOWN',
        confidence: fresh ? row.confidence : 'STALE',
        reason: fresh
          ? row.reason
          : 'Service assurance evaluation is stale.',
        usagePercent:
          typeof row.actual?.usagePercent === 'number'
            ? row.actual.usagePercent
            : null,
        simulated: true,
      };
    });

    const statuses = [
      ...pipeline.map(p => p.status),
      ...serviceChecks.map(c => c.status),
    ];

    const monitoringCoverage = pipeline.every(
      p => p.modeled && p.status !== 'UNKNOWN'
    ) ? 'FULLY_EVALUATED' : 'INCOMPLETE';

    const riskDrivers = [
      ...serviceChecks
        .filter(c => c.status === 'CRITICAL' || c.status === 'WARNING')
        .map(c => ({
          category: c.checkType,
          status: c.status,
          reason: c.reason,
        })),
      ...pipeline.flatMap(p =>
        p.evaluations
          .filter(e => e.status === 'CRITICAL' || e.status === 'WARNING')
          .map(e => ({
            category: p.stage,
            status: e.status,
            reason: e.reason,
          }))
      ),
    ].slice(0, 8);

    const critical = statuses.includes('CRITICAL');
    const warning = statuses.includes('WARNING');
    const unknown = statuses.includes('UNKNOWN');

    const summaryStatus = critical ? 'AT_RISK'
      : warning ? 'DEGRADED'
      : unknown ? 'NOT_VERIFIED'
      : 'OBSERVED_HEALTHY';

    const sourceChecks = pipeline[0].evaluations.filter(
      e => e.checkType === 'SOURCE_FRESHNESS'
    );


    // Connector health is shared SIEM evidence, not proof that
    // the customer's full ingestion pipeline is healthy.
    const siemEvidenceResult = await database.query(`
      SELECT DISTINCT ON (i.id)
        i.name,
        ih.status,
        ih.attempted_at AS "attemptedAt",
        ih.error_message AS "errorMessage"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN external_resource_mappings erm
        ON erm.managed_component_id = bi.component_id
      JOIN integrations i
        ON i.id = erm.integration_id
      LEFT JOIN LATERAL (
        SELECT status, attempted_at, error_message
        FROM integration_health
        WHERE integration_id = i.id
          AND (
            capability_key = 'COLLECT_OBSERVATIONS'
            OR capability_key IS NULL
          )
        ORDER BY attempted_at DESC, id DESC
        LIMIT 1
      ) ih ON TRUE
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND bi.item_type = 'SOURCE_FRESHNESS'
        AND i.enabled = TRUE
        AND i.connector_key = 'splunk'
      ORDER BY i.id
    `, [environmentId, serviceId]);

    const siemConnectorEvidence = siemEvidenceResult.rows.map(row => {
      const age = row.attemptedAt
        ? now - new Date(row.attemptedAt).getTime()
        : Infinity;

      return {
        name: row.name,
        status: age >= 0 && age <= 300000
          ? row.status ?? 'UNKNOWN'
          : 'UNKNOWN',
        checkedAt: row.attemptedAt,
        error: row.errorMessage,
        scope: 'SHARED_SPLUNK_CONNECTOR',
      };
    });

    return {
      ...scope.rows[0],
      environmentId,
      serviceId,
      summaryStatus,
      monitoringCoverage,
      serviceChecks,
      riskDrivers,
      siemConnectorEvidence,
      sourceDeliveryEvidence: {
        expected: sourceChecks.length,
        reporting: sourceChecks.filter(
          e => e.status === 'HEALTHY'
        ).length,
        overdue: sourceChecks.filter(
          e => e.status === 'CRITICAL'
        ).length,
        unverified: sourceChecks.filter(
          e => e.status === 'UNKNOWN'
        ).length,
      },
      missingStages: pipeline.filter(p => !p.modeled)
        .map(p => p.stage),
      pipeline,
      note:
        'Service assurance risk is not a confirmed outage. ' +
        'Recent source events demonstrate SIEM arrival, not independent ' +
        'collector or VPN availability. Simulated resource evidence ' +
        'is not production infrastructure monitoring.',
    };
  }
}
