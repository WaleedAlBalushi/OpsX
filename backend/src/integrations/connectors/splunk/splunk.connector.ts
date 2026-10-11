import {
  Connector,
  ConnectorBatch,
  ConnectorCapability,
  NormalizedDiscoveredResource,
  NormalizedObservation,
} from '../../core/connector';

import {
  SplunkClient,
} from './splunk.client';


export class SplunkConnector
  implements Connector {
  readonly key = 'splunk';
  private readonly index: string;
  private readonly source?: string;



  readonly capabilities:
    ConnectorCapability[] = [
      'TEST_CONNECTION',
      'DISCOVER_RESOURCES',
      'COLLECT_OBSERVATIONS',
    ];


  private readonly client:
    SplunkClient;


  constructor(
    config:
      Record<string, unknown>,

    password?: string,
  ) {

    const index = config.index;
    const source = config.source;

    if (typeof index !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(index)) {
      throw new Error('A valid Splunk index is required.');
    }

    if (source !== undefined &&
        (typeof source !== 'string' || !/^[a-zA-Z0-9_:.-]+$/.test(source))) {
      throw new Error('Invalid Splunk source filter.');
    }

    this.index = index;
    this.source = typeof source === 'string' ? source : undefined;

    const baseUrl =
      typeof config.baseUrl ===
      'string'
        ? config.baseUrl
        : 'https://opsx-splunk:8089';


    const username =
      typeof config.username ===
      'string'
        ? config.username
        : 'admin';


    const rejectUnauthorized =
      config.rejectUnauthorized ===
      true;


    if (!password) {
      throw new Error(
        'SPLUNK_LAB_PASSWORD is not configured.',
      );
    }


    this.client =
      new SplunkClient({
        baseUrl,
        username,
        password,
        rejectUnauthorized,
      });
  }


  async testConnection():
    Promise<boolean> {
    return this.client
      .testConnection();
  }



  async collectObservations(): Promise<NormalizedObservation[]> {
    const query =
      `search index=${this.index}${this.source ? ` source="${this.source}"` : ''} ` +
      '| stats max(_time) as lastTime latest(customer) as customer by host ' +
      '| table host customer lastTime';

    const results = await this.client.exportSearch(query);
    const observations: NormalizedObservation[] = [];

    for (const row of results) {
      const host = row.host?.trim();
      const seconds = Number(row.lastTime);

      if (!host || !Number.isFinite(seconds) || seconds <= 0) continue;

      observations.push({
        externalResourceType: 'splunk_host',
        externalResourceId: host,
        metricKey: 'last_event_at',
        valueType: 'TIMESTAMP',
        value: new Date(seconds * 1000),
        observedAt: new Date(),
        providerMetadata: {
          provider: 'splunk',
          index: this.index,
          customer: row.customer ?? null,
        },
      });
    }

    return observations;
  }

  async discoverResources():
    Promise<
      ConnectorBatch<
        NormalizedDiscoveredResource
      >
    > {
    const results =
      await this.client.exportSearch(
        `search index=${this.index}${this.source ? ` source="${this.source}"` : ''} ` +
        '| stats count as totalCount min(_time) as firstTime ' +
        'max(_time) as lastTime latest(customer) as customer by host ' +
        '| sort host ' +
        '| table host customer totalCount firstTime lastTime',
      );


    const now =
      new Date();


    const resources:
      NormalizedDiscoveredResource[] =
      [];


    for (const result of results) {
      const host =
        result.host?.trim();


      if (!host) {
        continue;
      }


      const totalEventCount =
        Number(
          result.totalCount ??
          0,
        );


      const firstTime =
        Number(
          result.firstTime ??
          0,
        );


      const lastTime =
        Number(
          result.lastTime ??
          0,
        );


      resources.push({
        externalResourceType:
          'splunk_host',

        externalResourceId:
          host,

        displayName:
          host,

        resourceKind:
          'TELEMETRY_SOURCE',

        observedAt:
          now,

        attributes: {
          provider:
            'splunk',
          customer:
            result.customer ?? null,


          sourceField:
            'host',

          totalEventCount:
            Number.isFinite(
              totalEventCount,
            )
              ? totalEventCount
              : null,

          firstEventAt:
            firstTime > 0
              ? new Date(
                  firstTime * 1000,
                ).toISOString()
              : null,

          lastEventAt:
            lastTime > 0
              ? new Date(
                  lastTime * 1000,
                ).toISOString()
              : null,
        },
      });
    }


    return {
      records:
        resources,

      completeness:
        'UNKNOWN',

      metadata: {
        provider:
          'splunk',

        discoveryMethod:
          'metadata_hosts',

        resultCount:
          resources.length,
      },
    };
  }
}
