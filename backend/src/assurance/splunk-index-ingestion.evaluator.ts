import { database } from '../persistence/database';

type Status = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

function isFresh(value: unknown, now: number): boolean {
  if (!value) return false;
  const time = new Date(value as string).getTime();
  return Number.isFinite(time) &&
    time <= now + 60000 &&
    now - time >= 0 &&
    now - time <= 300000;
}

export class SplunkIndexIngestionEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        b.environment_id,
        b.service_id,
        bi.config,
        ar.id AS rule_id
      FROM baseline_items bi
      JOIN service_baselines b ON b.id = bi.baseline_id
      JOIN assurance_rules ar
        ON ar.rule_key = 'SPLUNK_INDEX_INGESTION'
       AND ar.enabled = TRUE
      WHERE b.status = 'ACTIVE'
        AND bi.required = TRUE
        AND bi.item_type = 'SPLUNK_INDEX_INGESTION'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
    `);

    for (const req of requirements.rows) {
      const cfg = req.config;
      const integrationId = String(cfg.integrationId ?? '');
      const index = String(cfg.index ?? '');
      const windowMinutes = Number(cfg.window_minutes);
      const maxAgeMinutes = Number(cfg.max_age_minutes);
      const now = Date.now();

      const integrationResult = await database.query(`
        SELECT enabled, connector_key, config->>'index' AS index_name
        FROM integrations
        WHERE id::text = $1
      `, [integrationId]);

      const healthResult = await database.query(`
        SELECT status, attempted_at
        FROM integration_health
        WHERE integration_id::text = $1
          AND capability_key = 'COLLECT_OBSERVATIONS'
        ORDER BY attempted_at DESC, id DESC
        LIMIT 1
      `, [integrationId]);

      const findObservation = async (
        key: string,
        type: 'NUMBER' | 'TIMESTAMP',
      ) => {
        const result = await database.query(`
          SELECT id, value_number, value_timestamp, observed_at
          FROM observations
          WHERE integration_id::text = $1
            AND metric_key = $2
            AND value_type = $3
            AND provider_metadata->>'index' = $4
          ORDER BY observed_at DESC, id DESC
          LIMIT 1
        `, [integrationId, key, type, index]);

        return result.rows[0] ?? null;
      };

      const count = await findObservation(
        'splunk_index_event_count_15m', 'NUMBER'
      );

      const last = await findObservation(
        'splunk_index_last_event_at', 'TIMESTAMP'
      );

      const integration = integrationResult.rows[0];
      const health = healthResult.rows[0];

      const eventCount = count ? Number(count.value_number) : null;
      const lastTime = last?.value_timestamp
        ? new Date(last.value_timestamp).getTime()
        : NaN;

      const ageMinutes = Number.isFinite(lastTime)
        ? (now - lastTime) / 60000
        : null;

      let status: Status = 'UNKNOWN';
      let confidence = 'UNAVAILABLE';
      let reason = 'Insufficient index ingestion evidence.';

      if (
        !Number.isFinite(windowMinutes) ||
        !Number.isFinite(maxAgeMinutes) ||
        windowMinutes <= 0 ||
        maxAgeMinutes <= windowMinutes
      ) {
        reason = 'Invalid index ingestion thresholds.';
      } else if (
        !integration ||
        integration.enabled !== true ||
        integration.connector_key !== 'splunk' ||
        integration.index_name !== index
      ) {
        reason = 'Expected Splunk integration is unavailable.';
      } else if (!health || !isFresh(health.attempted_at, now)) {
        confidence = 'STALE';
        reason = 'Connector health evidence is stale.';
      } else if (health.status !== 'HEALTHY') {
        reason = 'Splunk collection failed; index status is unknown.';
      } else if (
        !count || !isFresh(count.observed_at, now) ||
        !last || !isFresh(last.observed_at, now)
      ) {
        confidence = 'STALE';
        reason = 'Recent index measurements are unavailable.';
      } else if (
        eventCount === null ||
        !Number.isInteger(eventCount) ||
        eventCount < 0 ||
        ageMinutes === null ||
        ageMinutes < -1
      ) {
        reason = 'Invalid index measurement.';
      } else if (eventCount > 0 && ageMinutes > windowMinutes) {
        reason = 'Event count disagrees with last-event timestamp.';
      } else if (eventCount === 0 && ageMinutes < windowMinutes) {
        reason = 'Event measurements disagree or are near the window boundary.';
      } else {
        confidence = 'COMPLETE';

        if (eventCount > 0) {
          status = 'HEALTHY';
          reason = `${index}: ${eventCount} indexed events within ${windowMinutes} minutes.`;
        } else if (ageMinutes > maxAgeMinutes) {
          status = 'CRITICAL';
          reason = `${index}: no indexed events for ${ageMinutes.toFixed(1)} minutes.`;
        } else {
          status = 'WARNING';
          reason = `${index}: no indexed events in the last ${windowMinutes} minutes.`;
        }
      }

      const result = await database.query(`
        INSERT INTO assurance_results (
          environment_id, service_id, rule_id,
          check_type, pipeline_stage, status,
          data_confidence, expected_snapshot,
          actual_snapshot, reason, observed_at, evaluated_at
        )
        VALUES (
          $1, $2, $3,
          'SPLUNK_INDEX_INGESTION', 'SIEM',
          $4, $5, $6, $7, $8, $9, NOW()
        )
        RETURNING id
      `, [
        req.environment_id,
        req.service_id,
        req.rule_id,
        status,
        confidence,
        JSON.stringify({
          index, windowMinutes, maxAgeMinutes,
          source: 'BOTSV3_LAB'
        }),
        JSON.stringify({
          integrationId,
          index,
          eventCount15m: eventCount,
          lastEventAt: last?.value_timestamp ?? null,
          ageMinutes,
          integrationStatus: health?.status ?? null,
          simulated: true,
        }),
        reason,
        count?.observed_at ?? null,
      ]);

      const ids = [count?.id, last?.id].filter(
        (id): id is string => typeof id === 'string'
      );

      if (ids.length) {
        await database.query(`
          INSERT INTO assurance_result_observations (
            assurance_result_id, observation_id
          )
          SELECT $1::uuid, UNNEST($2::uuid[])
          ON CONFLICT DO NOTHING
        `, [result.rows[0].id, ids]);
      }

      console.log(`[INDEX INGESTION] ${status}: ${reason}`);
    }
  }
}
