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
      const rows = result.rows.filter(row =>
        row.stage === stage &&
        (stage !== 'SOURCE' ||
          row.checkType === 'SOURCE_FRESHNESS')
      );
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
      SELECT DISTINCT ON (bi.item_type)
        bi.item_type AS "checkType",
        f.status,
        f.data_confidence AS confidence,
        f.reason,
        f.actual_snapshot AS actual,
        f.evaluated_at AS "evaluatedAt"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      LEFT JOIN LATERAL (
        SELECT
          ar.status, ar.data_confidence,
          ar.reason, ar.actual_snapshot, ar.evaluated_at
        FROM assurance_results ar
        WHERE ar.environment_id = b.environment_id
          AND ar.service_id = b.service_id
          AND ar.managed_component_id IS NULL
          AND ar.check_type = bi.item_type
        ORDER BY ar.evaluated_at DESC, ar.id DESC
        LIMIT 1
      ) f ON TRUE
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND bi.required = TRUE
        AND bi.item_type IN (
          'INGESTION_ESTIMATE',
          'SPLUNK_INDEX_INGESTION'
        )
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY bi.item_type, b.version DESC
    `, [environmentId, serviceId]);

    const serviceChecks = serviceResults.rows.map(row => {
      const evaluated = row.evaluatedAt
        ? new Date(row.evaluatedAt).getTime()
        : NaN;
      const age = now - evaluated;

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
        actual: fresh ? row.actual ?? null : null,
      };
    });

    const indexResult = await database.query(`
      SELECT
        i.name AS "integrationName",
        i.config->>'index' AS "indexName",
        d.checked_at AS "deliveryCheckedAt",
        d.sample_size AS "sampleSize",
        d.confirmed_count AS "confirmedCount",
        d.unverifiable_count AS "unverifiableCount",
        lag.value_number AS "lagP95Seconds"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN integrations i
        ON i.id::text = bi.config->>'integrationId'
      LEFT JOIN LATERAL (
        SELECT
          checked_at, sample_size,
          confirmed_count, unverifiable_count
        FROM lab_delivery_samples
        WHERE integration_id = i.id
        ORDER BY checked_at DESC, id DESC
        LIMIT 1
      ) d ON TRUE
      LEFT JOIN LATERAL (
        SELECT value_number
        FROM observations
        WHERE integration_id = i.id
          AND metric_key = 'splunk_index_lag_p95_seconds_15m'
          AND value_type = 'NUMBER'
          AND provider_metadata->>'index' = i.config->>'index'
          AND observed_at >= NOW() - INTERVAL '5 minutes'
          AND observed_at <= NOW() + INTERVAL '1 minute'
        ORDER BY observed_at DESC, id DESC
        LIMIT 1
      ) lag ON TRUE
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND bi.required = TRUE
        AND bi.item_type = 'SPLUNK_INDEX_INGESTION'
        AND i.enabled = TRUE
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      LIMIT 1
    `, [environmentId, serviceId]);

    const indexRow = indexResult.rows[0];
    const indexCheck = serviceChecks.find(
      check => check.checkType === 'SPLUNK_INDEX_INGESTION'
    );

    const sampleAge = indexRow?.deliveryCheckedAt
      ? now - new Date(indexRow.deliveryCheckedAt).getTime()
      : NaN;

    const sampleFresh =
      Number.isFinite(sampleAge) &&
      sampleAge >= -60000 &&
      sampleAge <= 720000;

    const sampled = Number(indexRow?.sampleSize ?? 0);
    const confirmed = Number(indexRow?.confirmedCount ?? 0);

    const serviceIndexEvidence = indexRow ? {
      integrationName: indexRow.integrationName,
      indexName: indexRow.indexName,
      status: indexCheck?.status ?? 'UNKNOWN',
      confidence: indexCheck?.confidence ?? 'UNAVAILABLE',
      reason: indexCheck?.reason ??
        'No recent customer index evaluation.',
      indexedEvents15m:
        typeof indexCheck?.actual?.eventCount15m === 'number'
          ? indexCheck.actual.eventCount15m : null,
      lagP95Seconds: indexRow.lagP95Seconds === null
        ? null : Number(indexRow.lagP95Seconds),
      deliveryVerification: {
        status: !indexRow.deliveryCheckedAt
          ? 'UNKNOWN'
          : !sampleFresh
            ? 'STALE'
            : sampled === 0
              ? 'UNKNOWN'
              : confirmed === sampled
                ? 'VERIFIED_SAMPLE'
                : 'NEEDS_REVIEW',
        sampled,
        confirmed,
        checkedAt: indexRow.deliveryCheckedAt ?? null,
        unverifiable: Number(indexRow.unverifiableCount ?? 0),
      },
    } : null;

    const statuses = [
      ...pipeline.map(p => p.status),
      ...serviceChecks.map(c => c.status),
    ];

    const monitoringCoverage =
      pipeline.every(p => p.modeled && p.status !== 'UNKNOWN') &&
      serviceChecks.every(check => check.status !== 'UNKNOWN') &&
      serviceChecks.length > 0
        ? 'FULLY_EVALUATED' : 'INCOMPLETE';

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
      serviceIndexEvidence,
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
