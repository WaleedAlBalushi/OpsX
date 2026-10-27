import { database } from '../persistence/database';

export class IntegrationHealthRepository {
  async success(
    integrationId: string,
    attemptedAt: Date,
  ): Promise<void> {
    await database.query(
      `
      INSERT INTO integration_health (
        integration_id,
        capability_key,
        status,
        attempted_at,
        completed_at,
        succeeded_at
      )
      VALUES (
        $1,
        'COLLECT_OBSERVATIONS',
        'HEALTHY',
        $2,
        NOW(),
        NOW()
      )
      `,
      [integrationId, attemptedAt],
    );
  }

  async failure(
    integrationId: string,
    attemptedAt: Date,
    message: string,
  ): Promise<void> {
    await database.query(
      `
      INSERT INTO integration_health (
        integration_id,
        capability_key,
        status,
        attempted_at,
        completed_at,
        error_message
      )
      VALUES (
        $1,
        'COLLECT_OBSERVATIONS',
        'FAILED',
        $2,
        NOW(),
        $3
      )
      `,
      [
        integrationId,
        attemptedAt,
        message,
      ],
    );
  }
}
