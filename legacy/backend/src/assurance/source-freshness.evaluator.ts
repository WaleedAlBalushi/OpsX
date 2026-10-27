import { database } from '../persistence/database';
import {
  evaluateSourceFreshness,
  type SourceFreshnessDecision,
} from './source-freshness.logic';

const MAX_COLLECTION_AGE_MS = 5 * 60 * 1000;

function evidenceFresh(value: unknown, now: Date): boolean {
  if (!value) return false;

  const timestamp = new Date(value as string).getTime();
  const age = now.getTime() - timestamp;

  return Number.isFinite(age) &&
    age >= -60_000 &&
    age <= MAX_COLLECTION_AGE_MS;
}

function unknown(
  reason: string,
  confidence: 'STALE' | 'UNAVAILABLE' = 'UNAVAILABLE',
  details: Record<string, unknown> = {},
): SourceFreshnessDecision {
  return {
    status: 'UNKNOWN',
    confidence,
    reason,
    actualSnapshot: details,
  };
}

export class SourceFreshnessEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        bi.component_id,
        bi.metric_key,
        bi.config,
        b.environment_id,
        b.service_id,
        ar.id AS rule_id
      FROM baseline_items bi
      JOIN service_baselines b
        ON b.id = bi.baseline_id
      JOIN assurance_rules ar
        ON ar.rule_key = 'SOURCE_NOT_REPORTING'
       AND ar.enabled = TRUE
      WHERE bi.item_type = 'SOURCE_FRESHNESS'
        AND bi.required = TRUE
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
    `);

    let reporting = 0;
    let critical = 0;
    let unknownCount = 0;

    for (const requirement of requirements.rows) {
      const now = new Date();
      const threshold = Number(requirement.config?.max_age_minutes);

      const mappings = await database.query(`
        SELECT
          i.id AS "integrationId",
          i.name AS "integrationName"
        FROM external_resource_mappings erm
        JOIN integrations i ON i.id = erm.integration_id
        WHERE erm.managed_component_id = $1
          AND erm.external_resource_type = 'splunk_host'
          AND i.enabled = TRUE
          AND i.connector_key = 'splunk'
      `, [requirement.component_id]);

      let decision: SourceFreshnessDecision;
      let observation: any = null;

      if (!Number.isFinite(threshold) || threshold <= 0) {
        decision = unknown('Invalid source freshness threshold.');
      } else if (mappings.rows.length !== 1) {
        decision = unknown(
          'Expected exactly one active Splunk integration mapping.',
          'UNAVAILABLE',
          { mappingCount: mappings.rows.length },
        );
      } else {
        const integrationId = mappings.rows[0].integrationId;

        const healthResult = await database.query(`
          SELECT status, attempted_at, error_message
          FROM integration_health
          WHERE integration_id = $1
            AND capability_key = 'COLLECT_OBSERVATIONS'
          ORDER BY attempted_at DESC, id DESC
          LIMIT 1
        `, [integrationId]);

        const observationResult = await database.query(`
          SELECT id, value_timestamp, observed_at
          FROM observations
          WHERE integration_id = $1
            AND managed_component_id = $2
            AND metric_key = $3
            AND value_type = 'TIMESTAMP'
          ORDER BY observed_at DESC, id DESC
          LIMIT 1
        `, [
          integrationId,
          requirement.component_id,
          requirement.metric_key,
        ]);

        const health = healthResult.rows[0];
        observation = observationResult.rows[0];

        if (!health) {
          decision = unknown('No Splunk collection health available.');
        } else if (!evidenceFresh(health.attempted_at, now)) {
          decision = unknown(
            'Splunk collection health is stale.',
            'STALE',
          );
        } else if (health.status !== 'HEALTHY') {
          decision = unknown(
            'Splunk collection is unavailable.',
            'UNAVAILABLE',
            {
              integrationStatus: health.status,
              integrationError: health.error_message ?? null,
            },
          );
        } else if (
          !observation ||
          !evidenceFresh(observation.observed_at, now)
        ) {
          decision = unknown(
            'No recent source measurement is available.',
            observation ? 'STALE' : 'UNAVAILABLE',
          );
        } else {
          const eventTime = observation.value_timestamp
            ? new Date(observation.value_timestamp)
            : null;

          if (
            eventTime &&
            (!Number.isFinite(eventTime.getTime()) ||
              eventTime.getTime() > now.getTime() + 60_000)
          ) {
            decision = unknown(
              'Invalid or future event timestamp.',
            );
          } else {
            decision = evaluateSourceFreshness({
              maxAgeMinutes: threshold,
              now,
              integrationStatus: health.status,
              lastEventAt: eventTime,
            });
          }
        }

        decision.actualSnapshot = {
          ...decision.actualSnapshot,
          integrationId,
          integrationName: mappings.rows[0].integrationName,
          lastEventAt: observation?.value_timestamp ?? null,
          lastCollectedAt: observation?.observed_at ?? null,
          integrationCheckedAt: health?.attempted_at ?? null,
        };
      }

      const result = await database.query(`
        INSERT INTO assurance_results (
          environment_id,
          service_id,
          managed_component_id,
          rule_id,
          check_type,
          pipeline_stage,
          status,
          data_confidence,
          expected_snapshot,
          actual_snapshot,
          reason,
          observed_at,
          evaluated_at
        )
        VALUES (
          $1,$2,$3,$4,
          'SOURCE_FRESHNESS',
          'SOURCE',
          $5,$6,$7,$8,$9,
          NOW(),NOW()
        )
        RETURNING id
      `, [
        requirement.environment_id,
        requirement.service_id,
        requirement.component_id,
        requirement.rule_id,
        decision.status,
        decision.confidence,
        JSON.stringify({ maxAgeMinutes: threshold }),
        JSON.stringify(decision.actualSnapshot),
        decision.reason,
      ]);

      if (observation && result.rows.length) {
        await database.query(`
          INSERT INTO assurance_result_observations (
            assurance_result_id, observation_id
          )
          VALUES ($1,$2)
        `, [result.rows[0].id, observation.id]);
      }

      if (decision.status === 'HEALTHY') reporting++;
      else if (decision.status === 'CRITICAL') critical++;
      else unknownCount++;
    }

    console.log(
      `[HOST ASSURANCE] Expected=${requirements.rows.length}` +
      ` Reporting=${reporting}` +
      ` Critical=${critical}` +
      ` Unknown=${unknownCount}`,
    );
  }
}
