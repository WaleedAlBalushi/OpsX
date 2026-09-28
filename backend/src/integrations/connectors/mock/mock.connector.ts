import {
  Connector,
  ConnectorCapability,
  NormalizedObservation,
} from '../../core/connector';

export class MockConnector implements Connector {
  readonly key = 'mock';

  readonly capabilities: ConnectorCapability[] = [
    'TEST_CONNECTION',
    'COLLECT_OBSERVATIONS',
  ];

  async testConnection(): Promise<boolean> {
    return true;
  }

  async collectObservations(): Promise<NormalizedObservation[]> {
    return [
      {
        externalResourceType: 'host',
        externalResourceId: 'server-04',
        metricKey: 'last_event_at',
        valueType: 'TIMESTAMP',
        value: new Date(),
        observedAt: new Date(),
        providerMetadata: {
          source: 'mock',
        },
      },
    ];
  }
}
