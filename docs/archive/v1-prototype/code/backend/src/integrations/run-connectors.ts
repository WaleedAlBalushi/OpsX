import { database } from '../persistence/database';
import { ObservationRepository } from '../observations/observation.repository';
import { IntegrationHealthRepository } from '../integration-health/integration-health.repository';
import { OperationalEventService } from '../operational-events/operational-event.service';

import { ConnectorRegistry } from './runtime/connector.registry';
import { ConnectorRunner } from './runtime/connector.runner';
import { IntegrationRepository } from './runtime/integration.repository';

async function run() {
  const runner = new ConnectorRunner(
    new IntegrationRepository(),
    new ConnectorRegistry(),
    new ObservationRepository(),
    new IntegrationHealthRepository(),
    new OperationalEventService(),
  );

  await runner.run();

  await database.end();
}

run().catch(async (error) => {
  console.error(error);
  await database.end();
  process.exit(1);
});
