import { SplunkConnector } from '../connectors/splunk/splunk.connector';
import { Connector } from '../core/connector';
import { MockConnector } from '../connectors/mock/mock.connector';
import { IntegrationRecord } from './integration';

type ConnectorFactory =
  (integration: IntegrationRecord) => Connector;

export class ConnectorRegistry {
  private readonly factories =
    new Map<string, ConnectorFactory>();

  constructor() {
    this.register('splunk', integration => new SplunkConnector(integration.config));
    this.register(
      'mock',
      (integration) =>
        new MockConnector(integration.config),
    );
  }

  register(
    key: string,
    factory: ConnectorFactory,
  ): void {
    this.factories.set(key, factory);
  }

  create(
    integration: IntegrationRecord,
  ): Connector {
    const factory =
      this.factories.get(integration.connectorKey);

    if (!factory) {
      throw new Error(
        `No connector registered for ${integration.connectorKey}`,
      );
    }

    return factory(integration);
  }
}
