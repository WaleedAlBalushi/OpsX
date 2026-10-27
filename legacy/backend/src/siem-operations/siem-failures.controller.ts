import { Controller, Get, Query } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('siem-operations/failures')
export class SiemFailuresController {
  @Get()
  async list(@Query('integrationId') integrationId = '') {
    const result = await database.query(`
      WITH matched AS (
        SELECT DISTINCT ON (
          e.observed_at,
          e.message,
          COALESCE(e.metadata->>'host', ''),
          COALESCE(e.metadata->>'component', '')
        )
          r.rule_key,
          e.message,
          e.observed_at,
          e.metadata->>'host' AS host,
          e.metadata->>'component' AS component
        FROM operational_events e
        JOIN operational_event_rules r
          ON r.id = e.matched_event_rule_id
        JOIN integrations source_i
          ON source_i.id = e.integration_id
        JOIN integrations target_i
          ON target_i.id::text = $1
         AND target_i.connector_key = 'splunk'
         AND target_i.enabled = TRUE
        WHERE e.event_type = 'SPLUNK_DIAGNOSTIC'
          AND e.classification IN ('WARNING', 'CRITICAL')
          AND e.observed_at >= NOW() - INTERVAL '24 hours'
          AND e.observed_at <= NOW() + INTERVAL '1 minute'
          AND (
            r.rule_key = 'SPLUNK_LOG_TRUNCATION'
            OR r.rule_key LIKE 'SPLUNK_OPERATION_%'
          )
          AND COALESCE(
            source_i.config->>'baseUrl',
            'https://opsx-splunk:8089'
          ) = COALESCE(
            target_i.config->>'baseUrl',
            'https://opsx-splunk:8089'
          )
        ORDER BY
          e.observed_at,
          e.message,
          COALESCE(e.metadata->>'host', ''),
          COALESCE(e.metadata->>'component', ''),
          e.id DESC
      ),
      categorized AS (
        SELECT
          CASE
            WHEN rule_key = 'SPLUNK_LOG_TRUNCATION'
              THEN 'DATA_LOSS'
            WHEN rule_key LIKE 'SPLUNK_OPERATION_LICENSE_%'
              THEN 'LICENSE'
            WHEN rule_key LIKE 'SPLUNK_OPERATION_INDEX_%'
              THEN 'INDEXING'
            WHEN rule_key LIKE 'SPLUNK_OPERATION_FORWARDING_%'
              THEN 'DELIVERY'
            ELSE 'OTHER'
          END AS category,
          message, observed_at, host, component
        FROM matched
      )
      SELECT
        category,
        COUNT(*)::int AS "eventCount",
        MAX(observed_at) AS "lastSeenAt",
        (ARRAY_AGG(message ORDER BY observed_at DESC))[1]
          AS "sampleMessage",
        (ARRAY_AGG(host ORDER BY observed_at DESC))[1]
          AS "sampleHost",
        (ARRAY_AGG(component ORDER BY observed_at DESC))[1]
          AS "sampleComponent"
      FROM categorized
      GROUP BY category
      ORDER BY MAX(observed_at) DESC
    `, [integrationId]);

    return {
      scope: 'SHARED_SPLUNK_SERVER',
      windowHours: 24,
      deduplication: 'Same event timestamp, message, host and component',
      note: 'Observed diagnostic signals, not confirmed outages. ' +
        'Repeated collection through multiple indexes is deduplicated. ' +
        'Do not attribute shared server errors to one customer.',
      summary: {
        categories: result.rows.length,
        events: result.rows.reduce(
          (sum, row) => sum + Number(row.eventCount), 0
        ),
      },
      signals: result.rows,
    };
  }
}
