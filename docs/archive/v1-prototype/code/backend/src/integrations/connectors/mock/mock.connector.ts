import {
  Connector,
  ConnectorCapability,
  NormalizedObservation,
  NormalizedOperationalEvent,
} from '../../core/connector';

export class MockConnector implements Connector {
  readonly key = 'mock';

  readonly capabilities: ConnectorCapability[] = [
    'TEST_CONNECTION',
    'COLLECT_OBSERVATIONS',
    'COLLECT_OPERATIONAL_EVENTS',
  ];

  constructor(
    private readonly config: Record<string, unknown> = {},
  ) {}

  async testConnection(): Promise<boolean> {
    return this.config.simulateConnectionFailure !== true;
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
        providerMetadata: { source: 'mock' },
      },
      {
        externalResourceType: 'collector',
        externalResourceId: 'collector-01',
        metricKey: 'operational_state',
        valueType: 'TEXT',
        value: 'UP',
        observedAt: new Date(),
        providerMetadata: { source: 'mock' },
      },
      {
        externalResourceType: 'vpn',
        externalResourceId: 'vpn-01',
        metricKey: 'operational_state',
        valueType: 'TEXT',
        value: 'DEGRADED',
        observedAt: new Date(),
        providerMetadata: { source: 'mock' },
      },
      {
        externalResourceType: 'siem',
        externalResourceId: 'siem-01',
        metricKey: 'operational_state',
        valueType: 'TEXT',
        value: 'DOWN',
        observedAt: new Date(),
        providerMetadata: { source: 'mock' },
      },
    ];
  }

  async collectOperationalEvents(): Promise<NormalizedOperationalEvent[]> {
    return [
      {
        eventType: 'SIEM_ERROR',
        externalCode: 'KNOWN_NOISE',
        message: 'Known harmless mock platform message.',
        observedAt: new Date(),
      },
      {
        externalResourceType: 'siem',
        externalResourceId: 'siem-01',
        eventType: 'SIEM_ERROR',
        externalCode: 'INDEXING_FAILURE',
        message: 'SIEM indexer cannot process incoming events.',
        observedAt: new Date(),
      },
      {
        eventType: 'PLATFORM_INFO',
        externalCode: 'NORMAL_EVENT',
        message: 'Normal informational platform event.',
        observedAt: new Date(),
      },
    ];
  }
}
