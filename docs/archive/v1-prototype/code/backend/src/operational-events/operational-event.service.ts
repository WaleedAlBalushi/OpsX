import { database } from '../persistence/database';
import { NormalizedOperationalEvent } from '../integrations/core/connector';

import {
  classifyOperationalEvent,
  OperationalEventRule,
} from './operational-event.logic';

export class OperationalEventService {
  async insert(
    integrationId: string,
    event: NormalizedOperationalEvent,
  ): Promise<void> {
    const rulesResult = await database.query(`
      SELECT
        id,
        match_config,
        classification,
        reason_template
      FROM operational_event_rules
      WHERE enabled = TRUE
      ORDER BY priority ASC
    `);

    const rules: OperationalEventRule[] =
      rulesResult.rows.map((rule) => ({
        id: rule.id,
        matchConfig: rule.match_config ?? {},
        classification: rule.classification,
        reasonTemplate: rule.reason_template,
      }));

    const decision = classifyOperationalEvent(
      {
        eventType: event.eventType,
        externalCode: event.externalCode,
        message: event.message,
      },
      rules,
    );

    let externalMappingId: string | null = null;
    let managedComponentId: string | null = null;

    if (
      event.externalResourceType &&
      event.externalResourceId
    ) {
      const mappingResult = await database.query(
        `
        SELECT
          id,
          managed_component_id
        FROM external_resource_mappings
        WHERE integration_id = $1
          AND external_resource_type = $2
          AND external_resource_id = $3
        LIMIT 1
        `,
        [
          integrationId,
          event.externalResourceType,
          event.externalResourceId,
        ],
      );

      if (mappingResult.rows.length > 0) {
        externalMappingId =
          mappingResult.rows[0].id;

        managedComponentId =
          mappingResult.rows[0]
            .managed_component_id;
      }
    }

    await database.query(
      `
      INSERT INTO operational_events (
        integration_id,
        managed_component_id,
        external_mapping_id,
        event_type,
        external_code,
        message,
        classification,
        matched_event_rule_id,
        classification_reason,
        metadata,
        observed_at,
        received_at
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,
        $7,$8,$9,$10,$11,NOW()
      )
      ON CONFLICT DO NOTHING
      `,
      [
        integrationId,
        managedComponentId,
        externalMappingId,
        event.eventType,
        event.externalCode ?? null,
        event.message,
        decision.classification,
        decision.matchedRuleId,
        decision.reason,
        JSON.stringify(event.metadata ?? {}),
        event.observedAt,
      ],
    );

    console.log(
      `EVENT ${event.externalCode ?? event.eventType} -> ${decision.classification}`,
    );
  }
}
