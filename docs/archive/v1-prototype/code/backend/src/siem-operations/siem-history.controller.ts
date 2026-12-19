import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('siem-operations/history')
export class SiemHistoryController {
  @Get()
  async findHistory() {
    const result = await database.query(`
      WITH ranked AS (
        SELECT
          o.integration_id,
          o.metric_key,
          o.value_number,
          o.observed_at,
          ROW_NUMBER() OVER (
            PARTITION BY
              o.integration_id,
              o.metric_key,
              FLOOR(EXTRACT(EPOCH FROM o.observed_at) / 300)
            ORDER BY o.observed_at DESC, o.id DESC
          ) AS rn
        FROM observations o
        JOIN integrations i ON i.id = o.integration_id
        WHERE i.enabled = TRUE
          AND i.connector_key = 'splunk'
          AND o.value_type = 'NUMBER'
          AND o.observed_at >= NOW() - INTERVAL '6 hours'
          AND o.observed_at <= NOW() + INTERVAL '1 minute'
          AND o.metric_key IN (
            'splunk_license_bytes_today',
            'splunk_internal_log_samples_15m',
            'splunk_internal_errors_15m',
            'splunk_internal_warnings_15m'
          )
      )
      SELECT
        integration_id AS "integrationId",
        metric_key AS "metricKey",
        value_number::float8 AS value,
        observed_at AS "observedAt"
      FROM ranked
      WHERE rn = 1
      ORDER BY integration_id, observed_at
    `);

    return {
      rangeHours: 6,
      sampling: 'Latest observation per five-minute bucket',
      source: 'SPLUNK_CONNECTOR',
      samples: result.rows,
    };
  }
}
