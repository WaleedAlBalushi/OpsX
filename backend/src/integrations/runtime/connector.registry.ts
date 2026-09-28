import { Connector } from '../core/connector';
import { MockConnector } from '../connectors/mock/mock.connector';
import { IntegrationRecord } from './integration';

type ConnectorFactory = (
  integration: IntegrationRecord,
) => Connector;

export class ConnectorRegistry {
  private readonly factories = new Map<string, ConnectorFactory>();

  constructor() {
    this.register('mock', () => new MockConnector());
  }

  register(key: string, factory: ConnectorFactory): void {
    this.factories.set(key, factory);
  }

  create(integration: IntegrationRecord): Connector {
    const factory = this.factories.get(integration.connectorKey);

    if (!factory) {
      throw new Error(
        `No connector registered for key: ${integration.connectorKey}`,
      );
    }

    return factory(integration);
  }
}
