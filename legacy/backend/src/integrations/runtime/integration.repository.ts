import { database } from '../../persistence/database';
import { IntegrationRecord } from './integration';

export class IntegrationRepository {
  async findEnabled(): Promise<IntegrationRecord[]> {
    const result = await database.query(`
      SELECT
        id,
        name,
        provider_key,
        connector_key,
        config
      FROM integrations
      WHERE enabled = TRUE
      ORDER BY name
    `);

    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      providerKey: row.provider_key,
      connectorKey: row.connector_key,
      config: row.config ?? {},
    }));
  }
}
