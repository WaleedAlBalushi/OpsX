import { database } from '../persistence/database';
import { evaluateSourceFreshness } from './source-freshness.logic';

export type SourceFreshnessMode =
  | 'live'
  | 'historical';

export interface SourceFreshnessEvaluationOptions {
  mode?: SourceFreshnessMode;
  evaluatedAt?: Date;
}

export class SourceFreshnessEvaluator {
  async evaluate(
    options: SourceFreshnessEvaluationOptions = {},
  ): Promise<void> {
    const mode =
      options.mode ?? 'live';

    const evaluatedAt =
      options.evaluatedAt ?? new Date();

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

      /*
       * Only use integration-health information
       * that existed at the evaluation time.
       *
       * Important for historical replay:
       * a 2026 integration state must not affect
       * a 2018 BOTSv3 evaluation.
       */
      const healthResult = await database.query(
        `
        SELECT
          ih.status,
          ih.error_message,
          ih.attempted_at
        FROM external_resource_mappings erm
        JOIN integration_health ih
          ON ih.integration_id = erm.integration_id
        WHERE erm.managed_component_id = $1
          AND ih.capability_key = 'COLLECT_OBSERVATIONS'
          AND ih.attempted_at <= $2
        ORDER BY ih.attempted_at DESC
        LIMIT 1
        `,
        [
          requirement.component_id,
          evaluatedAt,
        ],
      );

      const integrationHealth =
        healthResult.rows[0];

      /*
       * Read the latest observation that was
       * available at the evaluation time.
       *
       * value_timestamp must also not be in
       * the future relative to evaluatedAt.
       */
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
          AND observed_at <= $3
          AND value_timestamp <= $3
        ORDER BY observed_at DESC
        LIMIT 1
        `,
        [
          requirement.component_id,
          requirement.metric_key,
          evaluatedAt,
        ],
      );

      const observation =
        observationResult.rows[0];

      const decision = evaluateSourceFreshness({
        maxAgeMinutes,
        now: evaluatedAt,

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
          $10,
          $11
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

          JSON.stringify({
            ...decision.actualSnapshot,
            evaluationMode: mode,
          }),

          decision.reason,

          observation?.observed_at ?? null,

          evaluatedAt,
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
        `[${mode.toUpperCase()}] SOURCE_FRESHNESS -> ` +
        `${decision.status}: ${decision.reason}`,
      );
    }
  }
}
