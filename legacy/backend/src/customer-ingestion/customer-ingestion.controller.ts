import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('customer-ingestion')
export class CustomerIngestionController {
  @Get()
  async findAll() {
    const result = await database.query(`
      WITH scoped_sources AS (
        SELECT DISTINCT
          c.id AS customer_id,
          c.name AS customer,
          b.environment_id,
          b.service_id,
          mc.id AS component_id
        FROM service_baselines b
        JOIN environments e ON e.id = b.environment_id
        JOIN customers c ON c.id = e.customer_id
        JOIN baseline_items bi ON bi.baseline_id = b.id
        JOIN managed_components mc ON mc.id = bi.component_id
        WHERE b.status = 'ACTIVE'
          AND (b.effective_from IS NULL OR b.effective_from <= NOW())
          AND (b.effective_to IS NULL OR b.effective_to > NOW())
          AND bi.item_type = 'SOURCE_FRESHNESS'
          AND bi.required = TRUE
          AND mc.status = 'ACTIVE'
      ),
      latest_volume AS (
        SELECT DISTINCT ON (managed_component_id)
          managed_component_id,
          value_number,
          observed_at
        FROM observations
        WHERE metric_key = 'splunk_raw_size_estimate_24h'
          AND value_type = 'NUMBER'
          AND provider_metadata->>'provider' = 'splunk'
          AND managed_component_id IS NOT NULL
        ORDER BY managed_component_id, observed_at DESC, id DESC
      ),
      latest_count AS (
        SELECT DISTINCT ON (managed_component_id)
          managed_component_id,
          value_number
        FROM observations
        WHERE metric_key = 'splunk_event_count_24h'
          AND value_type = 'NUMBER'
          AND provider_metadata->>'provider' = 'splunk'
          AND managed_component_id IS NOT NULL
          AND observed_at >= NOW() - INTERVAL '3 minutes'
        ORDER BY managed_component_id, observed_at DESC, id DESC
      )
      SELECT
        s.customer_id AS "customerId",
        s.customer,
        s.environment_id AS "environmentId",
        s.service_id AS "serviceId",
        COUNT(*)::int AS "expectedSources",
        COUNT(*) FILTER (
          WHERE v.observed_at >= NOW() - INTERVAL '3 minutes'
        )::int AS "measuredSources",
        COALESCE(SUM(
          CASE
            WHEN v.observed_at >= NOW() - INTERVAL '3 minutes'
            THEN v.value_number ELSE 0
          END
        ), 0) AS "estimatedSize",
        COALESCE(SUM(
          CASE
            WHEN v.observed_at >= NOW() - INTERVAL '3 minutes'
            THEN ec.value_number ELSE 0
          END
        ), 0) AS "eventCount",
        MAX(v.observed_at) AS "lastMeasuredAt",
        (
          SELECT (bi.config->>'limit_gb_per_day')::numeric
          FROM service_baselines b
          JOIN baseline_items bi ON bi.baseline_id = b.id
          WHERE b.environment_id = s.environment_id
            AND b.service_id = s.service_id
            AND b.status = 'ACTIVE'
            AND bi.item_type = 'INGESTION_ESTIMATE'
            AND bi.required = TRUE
            AND (b.effective_from IS NULL OR b.effective_from <= NOW())
            AND (b.effective_to IS NULL OR b.effective_to > NOW())
          ORDER BY b.version DESC, bi.created_at DESC
          LIMIT 1
        ) AS "packageLimitGbDay" 
      FROM scoped_sources s
      LEFT JOIN latest_volume v
        ON v.managed_component_id = s.component_id
      LEFT JOIN latest_count ec
        ON ec.managed_component_id = s.component_id
      GROUP BY
        s.customer_id, s.customer,
        s.environment_id, s.service_id
      ORDER BY s.customer
    `);

    return {
      measurement: 'SPLUNK_RAW_SIZE_ESTIMATE_24H',
      note: 'Estimated from len(_raw). Not official Splunk license usage.',
      services: result.rows.map(row => ({
        customerId: row.customerId,
        customer: row.customer,
        environmentId: row.environmentId,
        serviceId: row.serviceId,
        expectedSources: row.expectedSources,
        measuredSources: row.measuredSources,
        status: row.expectedSources > 0 &&
                row.measuredSources === row.expectedSources
          ? 'AVAILABLE'
          : row.measuredSources > 0 ? 'PARTIAL' : 'UNKNOWN',
        estimatedGB24h: row.measuredSources > 0
          ? Number((Number(row.estimatedSize) / 1e9).toFixed(6))
          : null,
        events24h: row.measuredSources > 0
          ? Number(row.eventCount)
          : null,
        lastMeasuredAt: row.lastMeasuredAt,
        estimatedPackageStatus:
          row.packageLimitGbDay !== null &&
          Number(row.packageLimitGbDay) > 0 &&
          row.expectedSources > 0 &&
          row.measuredSources === row.expectedSources
            ? Number(row.estimatedSize) / 1e9 >
              Number(row.packageLimitGbDay)
              ? 'CRITICAL'
              : Number(row.estimatedSize) / 1e9 /
                Number(row.packageLimitGbDay) * 100 >= 80
                ? 'WARNING'
                : 'HEALTHY'
            : 'UNKNOWN',
        packageLimitGbDay: row.packageLimitGbDay === null
          ? null : Number(row.packageLimitGbDay),
        estimatedPackageUsagePercent:
          row.packageLimitGbDay !== null &&
          Number(row.packageLimitGbDay) > 0 &&
          row.expectedSources > 0 &&
          row.measuredSources === row.expectedSources
            ? Number((
                Number(row.estimatedSize) / 1e9 /
                Number(row.packageLimitGbDay) * 100
              ).toFixed(3))
            : null,
      })),
    };
  }
}
