import { database } from '../persistence/database';

export class SourceFreshnessEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        bi.id AS baseline_item_id,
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
    `);

    for (const requirement of requirements.rows) {
      const maxAgeMinutes =
        Number(requirement.config.max_age_minutes);

      const healthResult = await database.query(
        `
        SELECT
          ih.status,
          ih.error_message
        FROM external_resource_mappings erm
        JOIN integration_health ih
          ON ih.integration_id = erm.integration_id
        WHERE erm.managed_component_id = $1
          AND ih.capability_key = 'COLLECT_OBSERVATIONS'
        ORDER BY ih.attempted_at DESC
        LIMIT 1
        `,
        [requirement.component_id],
      );

      const integrationHealth =
        healthResult.rows[0];

      const observationResult = await database.query(
        `
        SELECT
          id,
          value_timestamp,
          observed_at
        FROM observations
        WHERE managed_component_id = $1
          AND metric_key = $2
          AND value_type = 'TIMESTAMP'
        ORDER BY observed_at DESC
        LIMIT 1
        `,
        [
          requirement.component_id,
          requirement.metric_key,
        ],
      );

      let status:
        | 'HEALTHY'
        | 'WARNING'
        | 'CRITICAL'
        | 'UNKNOWN';

      let confidence:
        | 'COMPLETE'
        | 'PARTIAL'
        | 'STALE'
        | 'UNAVAILABLE';

      let reason: string;
      let actualSnapshot: Record<string, unknown>;

      const observation = observationResult.rows[0];

      if (
        integrationHealth &&
        integrationHealth.status !== 'HEALTHY'
      ) {
        status = 'UNKNOWN';
        confidence = 'UNAVAILABLE';

        reason =
          'Integration is unavailable, so source freshness cannot be determined.';

        actualSnapshot = {
          integrationStatus: integrationHealth.status,
          integrationError:
            integrationHealth.error_message ?? null,
        };
      } else if (!observation) {
        status = 'UNKNOWN';
        confidence = 'UNAVAILABLE';

        reason =
          'No last-event observation is available.';

        actualSnapshot = {
          lastEventAt: null,
        };
      } else {
        const lastEventAt =
          new Date(observation.value_timestamp);

        const ageMs =
          Date.now() - lastEventAt.getTime();

        const ageMinutes =
          ageMs / 1000 / 60;

        if (ageMinutes > maxAgeMinutes) {
          status = 'CRITICAL';
          confidence = 'COMPLETE';

          reason =
            `Source exceeded freshness threshold. ` +
            `Age: ${ageMinutes.toFixed(1)} minutes. ` +
            `Maximum: ${maxAgeMinutes} minutes.`;
        } else {
          status = 'HEALTHY';
          confidence = 'COMPLETE';

          reason =
            `Source is reporting within the ` +
            `${maxAgeMinutes}-minute freshness threshold.`;
        }

        actualSnapshot = {
          lastEventAt: lastEventAt.toISOString(),
          ageMinutes,
        };
      }

      const result = await database.query(
        `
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
          $1,
          $2,
          $3,
          $4,
          'SOURCE_FRESHNESS',
          'SOURCE',
          $5,
          $6,
          $7,
          $8,
          $9,
          NOW(),
          NOW()
        )
        RETURNING id
        `,
        [
          requirement.environment_id,
          requirement.service_id,
          requirement.component_id,
          requirement.rule_id,
          status,
          confidence,
          JSON.stringify({
            maxAgeMinutes,
          }),
          JSON.stringify(actualSnapshot),
          reason,
        ],
      );

      if (observation) {
        await database.query(
          `
          INSERT INTO assurance_result_observations (
            assurance_result_id,
            observation_id
          )
          VALUES ($1, $2)
          `,
          [
            result.rows[0].id,
            observation.id,
          ],
        );
      }

      console.log(
        `SOURCE_FRESHNESS -> ${status}: ${reason}`,
      );
    }
  }
}
