import { database } from '../persistence/database';

export class OperationalEventRepository {
  async findRecent() {
    const result = await database.query(`
      SELECT
        oe.id,
        i.name AS integration,
        oe.event_type,
        oe.external_code,
        oe.message,
        oe.classification,
        oe.classification_reason,
        oe.observed_at
      FROM operational_events oe
      JOIN integrations i
        ON i.id = oe.integration_id
      ORDER BY oe.observed_at DESC
      LIMIT 50
    `);

    return result.rows.map((row) => ({
      id: row.id,
      integration: row.integration,
      eventType: row.event_type,
      externalCode: row.external_code,
      message: row.message,
      classification: row.classification,
      reason: row.classification_reason,
      observedAt: row.observed_at,
    }));
  }
}
