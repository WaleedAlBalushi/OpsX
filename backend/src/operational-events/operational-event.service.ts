import { database } from '../persistence/database';
import { NormalizedOperationalEvent } from '../integrations/core/connector';

export class OperationalEventService {
  async insert(
    integrationId: string,
    event: NormalizedOperationalEvent,
  ): Promise<void> {
    const rules = await database.query(`
      SELECT
        id,
        match_config,
        classification,
        reason_template
      FROM operational_event_rules
      WHERE enabled = TRUE
      ORDER BY priority ASC
    `);

    let classification = 'INFO';
    let matchedRuleId: string | null = null;
    let reason = 'No matching classification rule.';

    for (const rule of rules.rows) {
      const expectedCode =
        rule.match_config?.external_code;

      if (
        expectedCode &&
        expectedCode === event.externalCode
      ) {
        classification = rule.classification;
        matchedRuleId = rule.id;
        reason =
          rule.reason_template ??
          'Matched operational event rule';

        break;
      }
    }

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
        classification,
        matchedRuleId,
        reason,
        JSON.stringify(event.metadata ?? {}),
        event.observedAt,
      ],
    );

    console.log(
      `EVENT ${event.externalCode ?? event.eventType} -> ${classification}`,
    );
  }
}
