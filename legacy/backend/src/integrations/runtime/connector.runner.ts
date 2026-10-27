import { DiscoveredResourceRepository } from './discovered-resource.repository';
import { ObservationRepository } from '../../observations/observation.repository';
import { IntegrationHealthRepository } from '../../integration-health/integration-health.repository';
import { OperationalEventService } from '../../operational-events/operational-event.service';
import { ConnectorRegistry } from './connector.registry';
import { IntegrationRepository } from './integration.repository';

export class ConnectorRunner {
  private readonly discoveredResources = new DiscoveredResourceRepository();

  constructor(
    private readonly integrations: IntegrationRepository,
    private readonly registry: ConnectorRegistry,
    private readonly observations: ObservationRepository,
    private readonly health: IntegrationHealthRepository,
    private readonly events: OperationalEventService,
  ) {}

  async run(): Promise<void> {
    const integrations =
      await this.integrations.findEnabled();

    for (const integration of integrations) {
      const attemptedAt = new Date();

      console.log(
        `Running integration: ${integration.name} (${integration.connectorKey})`,
      );

      try {
        const connector =
          this.registry.create(integration);

        const connected =
          await connector.testConnection();

        if (!connected) {
          await this.health.failure(
            integration.id,
            attemptedAt,
            'Connector testConnection returned false.',
          );

          console.log(
            `Connection failed: ${integration.name}`,
          );

          continue;
        }


        if (connector.discoverResources) {
          const batch = await connector.discoverResources();

          await this.discoveredResources.upsertMany(
            integration.id,
            batch.records,
          );

          console.log(
            `Discovered ${batch.records.length} resources from ${integration.name}`,
          );
        }

        if (connector.collectObservations) {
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

        if (connector.collectOperationalEvents) {
          const events =
            await connector.collectOperationalEvents();

          for (const event of events) {
            await this.events.insert(
              integration.id,
              event,
            );
          }
        }

        await this.health.success(
          integration.id,
          attemptedAt,
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : String(error);

        await this.health.failure(
          integration.id,
          attemptedAt,
          message,
        );

        console.error(
          `Integration failed: ${integration.name}`,
        );
        console.error(message);
      }
    }
  }
}
