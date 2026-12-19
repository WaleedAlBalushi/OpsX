
import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('siem-operations/diagnostics')
export class SiemDiagnosticsController {
  @Get()
  async findRecent() {
    const result = await database.query(`
      SELECT
        e.id,
        i.name AS integration,
        e.external_code AS "code",
        e.classification,
        e.message,
        e.metadata->>'logLevel' AS "logLevel",
        e.metadata->>'component' AS "component",
        e.observed_at AS "observedAt"
      FROM operational_events e
      JOIN integrations i ON i.id = e.integration_id
      WHERE e.event_type = 'SPLUNK_DIAGNOSTIC'
        AND e.observed_at >= NOW() - INTERVAL '24 hours'
      ORDER BY e.observed_at DESC, e.id DESC
      LIMIT 40
    `);

    return {
      source: 'SPLUNK_INTERNAL_LOGS',
      events: result.rows,
      note: 'Observed diagnostics. Classification does not prove an outage.',
    };
  }
}
