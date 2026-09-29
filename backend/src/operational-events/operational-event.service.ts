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
      },
      rules,
    );

    await database.query(
      `
      INSERT INTO operational_events (
        integration_id,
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
        $1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()
      )
      `,
      [
        integrationId,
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
