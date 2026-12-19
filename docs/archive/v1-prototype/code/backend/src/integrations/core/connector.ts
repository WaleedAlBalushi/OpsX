export type ConnectorCapability =
  | 'TEST_CONNECTION'
  | 'DISCOVER_RESOURCES'
  | 'COLLECT_OBSERVATIONS'
  | 'COLLECT_OPERATIONAL_EVENTS'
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

export interface NormalizedOperationalEvent {
  externalResourceType?: string;
  externalResourceId?: string;

  eventType: string;
  externalCode?: string;
  message: string;

  observedAt: Date;
  metadata?: Record<string, unknown>;
}


export type ConnectorCompleteness = 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';

export interface ConnectorBatch<T> {
  records: T[];
  completeness: ConnectorCompleteness;
  cursorAfter?: string;
  metadata?: Record<string, unknown>;
}

export interface NormalizedDiscoveredResource {
  externalResourceType: string;
  externalResourceId: string;
  displayName?: string;
  resourceKind?: string;
  attributes?: Record<string, unknown>;
  observedAt: Date;
}

export interface Connector {
  readonly key: string;
  readonly capabilities: ConnectorCapability[];

  testConnection(): Promise<boolean>;

  discoverResources?(): Promise<
    ConnectorBatch<NormalizedDiscoveredResource>
  >;


  collectObservations?(): Promise<NormalizedObservation[]>;

  collectOperationalEvents?(): Promise<NormalizedOperationalEvent[]>;
}
