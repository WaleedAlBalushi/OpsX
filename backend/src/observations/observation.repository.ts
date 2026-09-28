import { database } from '../persistence/database';
import { NormalizedObservation } from '../integrations/core/connector';

export class ObservationRepository {
  async insert(
    integrationId: string,
    observation: NormalizedObservation,
  ): Promise<void> {
    const columns = {
      valueNumber: null as number | null,
      valueText: null as string | null,
      valueBoolean: null as boolean | null,
      valueTimestamp: null as Date | null,
      valueJson: null as Record<string, unknown> | null,
    };

    switch (observation.valueType) {
      case 'NUMBER':
        columns.valueNumber = observation.value as number;
        break;

      case 'TEXT':
        columns.valueText = observation.value as string;
        break;

      case 'BOOLEAN':
        columns.valueBoolean = observation.value as boolean;
        break;

      case 'TIMESTAMP':
        columns.valueTimestamp = observation.value as Date;
        break;

      case 'JSON':
        columns.valueJson = observation.value as Record<string, unknown>;
        break;
    }

    await database.query(
      `
      INSERT INTO observations (
        integration_id,
        metric_key,
        value_type,
        value_number,
        value_text,
        value_boolean,
        value_timestamp,
        value_json,
        unit,
        observed_at,
        received_at,
        provider_metadata
      )
      VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, NOW(), $11
      )
      `,
      [
        integrationId,
        observation.metricKey,
        observation.valueType,
        columns.valueNumber,
        columns.valueText,
        columns.valueBoolean,
        columns.valueTimestamp,
        columns.valueJson
          ? JSON.stringify(columns.valueJson)
          : null,
        observation.unit ?? null,
        observation.observedAt,
        JSON.stringify(observation.providerMetadata ?? {}),
      ],
    );
  }
}
