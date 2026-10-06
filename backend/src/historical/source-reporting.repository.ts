import { database } from '../persistence/database';
import { evaluateSourceFreshness } from '../assurance/source-freshness.logic';

export class SourceReportingRepository {
  async getSummary() {
    const integrations = await database.query(`
      SELECT id, name, config->'sourceReporting' AS baseline
      FROM integrations
      WHERE config->'sourceReporting'->>'mode' = 'historical'
      ORDER BY name
    `);

    const groups = [];

    for (const integration of integrations.rows) {
      const baseline = integration.baseline;
      const expected: unknown = baseline.expectedSources;
      const asOf = new Date(baseline.asOf);
      const threshold = baseline.maxAgeMinutes;

      if (
        !Array.isArray(expected) ||
        !expected.every(host => typeof host === 'string' && host.length > 0) ||
        new Set(expected).size !== expected.length ||
        !Number.isFinite(asOf.getTime()) ||
        typeof threshold !== 'number' ||
        !Number.isFinite(threshold) || threshold <= 0
      ) {
        throw new Error('Invalid historical source baseline.');
      }

      const evidence = await database.query(`
        SELECT m.external_resource_id AS host,
               o.id, o.value_timestamp
        FROM observations o
        JOIN external_resource_mappings m
          ON m.id = o.external_mapping_id
          AND m.integration_id = o.integration_id
        WHERE o.integration_id = $1
          AND m.external_resource_type = 'host'
          AND o.metric_key = 'last_event_at'
          AND o.value_type = 'TIMESTAMP'
          AND o.provider_metadata->>'mode' = 'historical'
          AND o.provider_metadata->>'evaluationTime' = $2
          AND o.observed_at = $3
      `, [integration.id, asOf.toISOString(), asOf]);

      const sources = (expected as string[]).map(host => {
        const matches = evidence.rows.filter(row => row.host === host);
        const observation = matches.length === 1 ? matches[0] : null;
        const lastEvent = observation?.value_timestamp
          ? new Date(observation.value_timestamp)
          : null;
        const invalid = matches.length > 1 || (
          lastEvent !== null && (
            !Number.isFinite(lastEvent.getTime()) ||
            lastEvent.getTime() >= asOf.getTime()
          )
        );

        const decision = evaluateSourceFreshness({
          now: asOf,
          maxAgeMinutes: threshold,
          lastEventAt: invalid ? null : lastEvent,
          integrationStatus:
            baseline.collectionStatus === 'COMPLETE' && !invalid
              ? null : 'UNAVAILABLE',
        });

        return {
          host,
          status: decision.status,
          reportingState: decision.status === 'HEALTHY'
            ? 'REPORTING'
            : decision.status === 'CRITICAL' ? 'OVERDUE' : 'UNKNOWN',
          confidence: decision.confidence,
          lastEventAt: !invalid && lastEvent ? lastEvent.toISOString() : null,
          ageMinutes: decision.actualSnapshot.ageMinutes ?? null,
          reason: decision.reason,
          observationId: observation?.id ?? null,
        };
      });

      groups.push({
        integrationId: integration.id,
        integrationName: integration.name,
        baselineLabel: baseline.label,
        baselineType: 'demo',
        evaluatedAt: asOf.toISOString(),
        maxAgeMinutes: threshold,
        importedAt: baseline.importedAt ?? null,
        counts: {
          expected: sources.length,
          reporting: sources.filter(row => row.reportingState === 'REPORTING').length,
          overdue: sources.filter(row => row.reportingState === 'OVERDUE').length,
          unknown: sources.filter(row => row.reportingState === 'UNKNOWN').length,
        },
        sources,
      });
    }

    return {
      mode: 'historical',
      availability: groups.length ? 'AVAILABLE' : 'NO_BASELINE',
      interpretation:
        'Reporting freshness against a demo inventory. Overdue logs do not prove a host is down.',
      groups,
    };
  }
}
