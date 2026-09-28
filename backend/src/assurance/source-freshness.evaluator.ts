import { database } from '../persistence/database';
import { evaluateSourceFreshness } from './source-freshness.logic';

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

      const observation =
        observationResult.rows[0];

      const decision = evaluateSourceFreshness({
        maxAgeMinutes,
        now: new Date(),
        integrationStatus:
          integrationHealth?.status ?? null,
        integrationError:
          integrationHealth?.error_message ?? null,
        lastEventAt: observation
          ? new Date(observation.value_timestamp)
          : null,
      });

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
          decision.status,
          decision.confidence,
          JSON.stringify({
            maxAgeMinutes,
          }),
          JSON.stringify(
            decision.actualSnapshot,
          ),
          decision.reason,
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
        `SOURCE_FRESHNESS -> ${decision.status}: ${decision.reason}`,
      );
    }
  }
}
