import { MockConnector } from './connectors/mock/mock.connector';

async function run() {
  const connector = new MockConnector();

  console.log('Connector:', connector.key);
  console.log('Capabilities:', connector.capabilities);
  console.log('Connected:', await connector.testConnection());

  const observations = await connector.collectObservations();

  console.log(observations);
}

run();
