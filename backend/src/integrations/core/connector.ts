export type ConnectorCapability =
  | 'TEST_CONNECTION'
  | 'DISCOVER_RESOURCES'
  | 'COLLECT_OBSERVATIONS'
  | 'COLLECT_HEALTH'
  | 'DISCOVER_RELATIONSHIPS'
  | 'COLLECT_WORKFLOW_CONTEXT';

export type ObservationValueType =
  | 'NUMBER'
  | 'TEXT'
  | 'BOOLEAN'
  | 'TIMESTAMP'
  | 'JSON';

export interface NormalizedObservation {
  externalResourceType?: string;
  externalResourceId?: string;

  metricKey: string;
  valueType: ObservationValueType;
  value: number | string | boolean | Date | Record<string, unknown>;

  unit?: string;

  observedAt: Date;
  providerMetadata?: Record<string, unknown>;
}

export interface Connector {
  readonly key: string;
  readonly capabilities: ConnectorCapability[];

  testConnection(): Promise<boolean>;

  collectObservations?(): Promise<NormalizedObservation[]>;
}
