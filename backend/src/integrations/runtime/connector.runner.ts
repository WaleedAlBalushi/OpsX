import { ObservationRepository } from '../../observations/observation.repository';
import { ConnectorRegistry } from './connector.registry';
import { IntegrationRepository } from './integration.repository';

export class ConnectorRunner {
  constructor(
    private readonly integrations: IntegrationRepository,
    private readonly registry: ConnectorRegistry,
    private readonly observations: ObservationRepository,
  ) {}

  async run(): Promise<void> {
    const integrations = await this.integrations.findEnabled();

    for (const integration of integrations) {
      console.log(
        `Running integration: ${integration.name} (${integration.connectorKey})`,
      );

      const connector = this.registry.create(integration);

      const connected = await connector.testConnection();

      if (!connected) {
        console.log(`Connection failed: ${integration.name}`);
        continue;
      }

      if (!connector.collectObservations) {
        console.log(
          `No observation capability: ${integration.name}`,
        );
        continue;
      }

      const observations =
        await connector.collectObservations();

      for (const observation of observations) {
        await this.observations.insert(
          integration.id,
          observation,
        );
      }

      console.log(
        `Stored ${observations.length} observation(s) from ${integration.name}`,
      );
    }
  }
}
