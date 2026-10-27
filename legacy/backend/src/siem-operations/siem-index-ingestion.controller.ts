import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('siem-index-ingestion')
export class SiemIndexIngestionController {
  @Get()
  async list() {
    const result = await database.query(`
      SELECT
        i.id::text AS "integrationId",
        i.config->>'index' AS "indexName",
        c.name AS customer,
        bi.config->>'max_age_minutes' AS "thresholdMinutes",
        ar.status,
        ar.reason,
        ar.data_confidence AS confidence,
        ar.evaluated_at AS "evaluatedAt",
        ar.actual_snapshot AS actual,

        (
          SELECT o.value_number::float8
          FROM observations o
          WHERE o.integration_id = i.id
            AND o.metric_key = 'splunk_index_lag_p95_seconds_15m'
            AND o.value_type = 'NUMBER'
            AND o.provider_metadata->>'index' = i.config->>'index'
            AND o.observed_at >= NOW() - INTERVAL '5 minutes'
            AND o.observed_at <= NOW() + INTERVAL '1 minute'
          ORDER BY o.observed_at DESC, o.id DESC
          LIMIT 1
        ) AS "indexLagP95Seconds",

        issue.id::text AS "issueId",
        delivery.checked_at AS "deliveryCheckedAt",
        delivery.sample_size AS "deliverySampleSize",
        delivery.confirmed_count AS "deliveryConfirmed",
        delivery.unverifiable_count AS "deliveryUnverifiable"

      FROM baseline_items bi
      JOIN service_baselines b ON b.id = bi.baseline_id
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN integrations i
        ON i.id::text = bi.config->>'integrationId'
      LEFT JOIN LATERAL (
        SELECT status, reason, data_confidence,
               evaluated_at, actual_snapshot
        FROM assurance_results
        WHERE environment_id = b.environment_id
          AND service_id = b.service_id
          AND check_type = 'SPLUNK_INDEX_INGESTION'
        ORDER BY evaluated_at DESC, id DESC
        LIMIT 1
      ) ar ON TRUE
      LEFT JOIN LATERAL (
        SELECT id
        FROM customer_issues
        WHERE environment_id = b.environment_id
          AND service_id = b.service_id
          AND component_id IS NULL
          AND check_type = 'SPLUNK_INDEX_INGESTION'
          AND state = 'OPEN'
        ORDER BY last_seen_at DESC
        LIMIT 1
      ) issue ON TRUE
      LEFT JOIN LATERAL (
        SELECT checked_at, sample_size,
               confirmed_count, unverifiable_count
        FROM lab_delivery_samples
        WHERE integration_id = i.id
        ORDER BY checked_at DESC, id DESC
        LIMIT 1
      ) delivery ON TRUE
      WHERE b.status = 'ACTIVE'
        AND bi.item_type = 'SPLUNK_INDEX_INGESTION'
      ORDER BY c.name
    `);

    const now = Date.now();

    return {
      source: 'SPLUNK_CUSTOMER_INDEX',
      note: 'Index-level monitoring. Shared Splunk diagnostics are not customer-specific incidents.',
      indices: result.rows.map(row => {
        const evaluated = row.evaluatedAt
          ? new Date(row.evaluatedAt).getTime()
          : NaN;

        const current =
          Number.isFinite(evaluated) &&
          evaluated <= now + 60000 &&
          now - evaluated >= 0 &&
          now - evaluated <= 300000;

        return {
          integrationId: row.integrationId,
          indexName: row.indexName,
          customer: row.customer,
          status: current ? row.status : 'UNKNOWN',
          confidence: current ? row.confidence : 'STALE',
          reason: current
            ? row.reason
            : 'No fresh assurance evaluation.',
          eventCount15m: current
            ? row.actual?.eventCount15m ?? null
            : null,
          lastEventAt: row.actual?.lastEventAt ?? null,
          thresholdMinutes: Number(row.thresholdMinutes),
          indexLagP95Seconds:
            current && row.indexLagP95Seconds !== null
              ? Number(row.indexLagP95Seconds)
              : null,

          evaluatedAt: row.evaluatedAt,
          issueId: current ? row.issueId : null,
          delivery: (() => {
            const checked = row.deliveryCheckedAt
              ? new Date(row.deliveryCheckedAt).getTime()
              : NaN;

            const age = now - checked;
            const recent =
              Number.isFinite(age) &&
              age >= -60000 &&
              age <= 720000;

            const sampled = Number(row.deliverySampleSize ?? 0);
            const confirmed = Number(row.deliveryConfirmed ?? 0);

            return {
              status: !row.deliveryCheckedAt
                ? 'UNKNOWN'
                : !recent
                  ? 'STALE'
                  : sampled === 0
                    ? 'UNKNOWN'
                    : confirmed === sampled
                      ? 'VERIFIED_SAMPLE'
                      : 'NEEDS_REVIEW',
              sampled,
              confirmed,
              unverifiable: Number(row.deliveryUnverifiable ?? 0),
              checkedAt: row.deliveryCheckedAt ?? null,
            };
          })(),

        };
      }),
    };
  }
}
