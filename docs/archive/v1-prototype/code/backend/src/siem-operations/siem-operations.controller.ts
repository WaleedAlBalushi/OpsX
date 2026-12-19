import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('siem-operations')
export class SiemOperationsController {
  @Get()
  async findAll() {
    const result = await database.query(`
      WITH latest AS (
        SELECT DISTINCT ON (o.integration_id, o.metric_key)
          o.integration_id, o.metric_key,
          o.value_number, o.observed_at
        FROM observations o
        JOIN integrations i ON i.id = o.integration_id
        WHERE i.enabled = TRUE
          AND i.connector_key = 'splunk'
          AND o.observed_at >= NOW() - INTERVAL '5 minutes'
          AND o.metric_key IN (
            'splunk_license_bytes_today',
            'splunk_internal_log_samples_15m',
            'splunk_internal_errors_15m',
            'splunk_internal_warnings_15m'
          )
        ORDER BY o.integration_id, o.metric_key,
                 o.observed_at DESC, o.id DESC
      ),
      metrics AS (
        SELECT integration_id,
          MAX(value_number) FILTER (
            WHERE metric_key = 'splunk_license_bytes_today'
          ) AS license_bytes,
          MAX(value_number) FILTER (
            WHERE metric_key = 'splunk_internal_log_samples_15m'
          ) AS log_samples,
          MAX(value_number) FILTER (
            WHERE metric_key = 'splunk_internal_errors_15m'
          ) AS errors,
          MAX(value_number) FILTER (
            WHERE metric_key = 'splunk_internal_warnings_15m'
          ) AS warnings,
          MAX(observed_at) AS measured_at
        FROM latest
        GROUP BY integration_id
      )
      SELECT
        i.id, i.name,
        i.config->>'index' AS "indexName",
        m.license_bytes AS "licenseBytes",
        m.log_samples AS "logSamples",
        m.errors, m.warnings,
        m.measured_at AS "measuredAt"
      FROM integrations i
      LEFT JOIN metrics m ON m.integration_id = i.id
      WHERE i.enabled = TRUE AND i.connector_key = 'splunk'
      ORDER BY i.name
    `);

    return {
      scope: 'SPLUNK_INDEX_AND_PLATFORM',
      note: 'License data is index-level. Diagnostics are observed counts, not confirmed incidents.',
      integrations: result.rows.map(row => ({
        id: row.id,
        name: row.name,
        indexName: row.indexName,
        licenseStatus: row.licenseBytes === null ? 'UNKNOWN' : 'AVAILABLE',
        licenseMBToday: row.licenseBytes === null
          ? null : Number((Number(row.licenseBytes) / 1e6).toFixed(3)),
        diagnosticsStatus: row.logSamples === null ? 'UNKNOWN' : 'AVAILABLE',
        logSamples15m: row.logSamples === null ? null : Number(row.logSamples),
        errors15m: row.errors === null ? null : Number(row.errors),
        warnings15m: row.warnings === null ? null : Number(row.warnings),
        measuredAt: row.measuredAt,
      })),
    };
  }
}
