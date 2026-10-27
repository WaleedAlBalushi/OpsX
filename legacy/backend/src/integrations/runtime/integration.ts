export interface IntegrationRecord {
  id: string;
  name: string;
  providerKey: string;
  connectorKey: string;
  config: Record<string, unknown>;
}
