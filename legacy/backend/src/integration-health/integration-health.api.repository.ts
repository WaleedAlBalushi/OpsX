import { database } from '../persistence/database';

export class IntegrationHealthApiRepository {
  async findLatest() {
    const result = await database.query(`
      SELECT DISTINCT ON (
        ih.integration_id,
        ih.capability_key
      )
        ih.id,
        i.name AS integration,
        ih.capability_key,
        ih.status,
        ih.attempted_at,
        ih.completed_at,
        ih.succeeded_at,
        ih.error_message
      FROM integration_health ih
      JOIN integrations i
        ON i.id = ih.integration_id
      ORDER BY
        ih.integration_id,
        ih.capability_key,
        ih.attempted_at DESC
    `);

    return result.rows.map((row) => ({
      id: row.id,
      integration: row.integration,
      capability: row.capability_key,
      status: row.status,
      attemptedAt: row.attempted_at,
      completedAt: row.completed_at,
      succeededAt: row.succeeded_at,
      errorMessage: row.error_message,
    }));
  }
}
