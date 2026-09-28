import { MockConnector } from './connectors/mock/mock.connector';
import { ObservationRepository } from '../observations/observation.repository';
import { database } from '../persistence/database';

async function run() {
  const connector = new MockConnector();
  const repository = new ObservationRepository();

  const integrationId = '95e4a342-0c77-44b3-a16e-0fc7c41db675';

  const observations = await connector.collectObservations();

  for (const observation of observations) {
    await repository.insert(integrationId, observation);
  }

  console.log(`Stored ${observations.length} observation(s)`);

  await database.end();
}

run().catch(async (error) => {
  console.error(error);
  await database.end();
  process.exit(1);
});
