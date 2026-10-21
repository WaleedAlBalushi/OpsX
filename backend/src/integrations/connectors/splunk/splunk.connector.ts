import { createHash } from 'node:crypto';
import { buildHostLicenseUsageTodaySearch } from './license-usage';
import { buildLicenseUsageTodaySearch } from './license-usage';
import {
  Connector,
  ConnectorBatch,
  ConnectorCapability,
  NormalizedDiscoveredResource,
  NormalizedObservation,
  NormalizedOperationalEvent,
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
      'COLLECT_OPERATIONAL_EVENTS',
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
    const scope = `search index=${this.index}${this.source ? ` source="${this.source}"` : ''}`;

    // Existing source inventory and latest event time.
    const hosts = await this.client.exportSearch(
      `${scope} | stats max(_time) as lastTime latest(customer) as customer by host | table host customer lastTime`
    );

    // A rolling 24-hour raw-payload-size estimate.
    // len(_raw) is a proxy; this is NOT licensed/billable ingestion.
    const volumes = await this.client.exportSearch(
      `${scope} earliest=-24h latest=now ` +
      '| eval rawSize=len(_raw) ' +
      '| stats sum(rawSize) as rawSize count as eventCount by host ' +
      '| table host rawSize eventCount'
    );

    const volumeByHost = new Map(
      volumes
        .filter(row => row.host?.trim())
        .map(row => [
          row.host.trim(),
          {
            size: Number(row.rawSize) || 0,
            count: Number(row.eventCount) || 0,
          },
        ])
    );

    const now = new Date();
    const observations: NormalizedObservation[] = [];

    for (const row of hosts) {
      const host = row.host?.trim();
      const seconds = Number(row.lastTime);

      if (!host || !Number.isFinite(seconds) || seconds <= 0) continue;

      const identity = {
        externalResourceType: 'splunk_host',
        externalResourceId: host,
        observedAt: now,
      };

      const metadata = {
        provider: 'splunk',
        index: this.index,
        customer: row.customer ?? null,
      };

      observations.push({
        ...identity,
        metricKey: 'last_event_at',
        valueType: 'TIMESTAMP',
        value: new Date(seconds * 1000),
        providerMetadata: metadata,
      });

      const volume = volumeByHost.get(host) ?? { size: 0, count: 0 };

      observations.push({
        ...identity,
        metricKey: 'splunk_raw_size_estimate_24h',
        valueType: 'NUMBER',
        value: volume.size,
        unit: 'approx_bytes',
        providerMetadata: {
          ...metadata,
          measurement: 'len(_raw)',
          windowHours: 24,
          billingMetric: false,
          simulation: true,
        },
      });

      observations.push({
        ...identity,
        metricKey: 'splunk_event_count_24h',
        valueType: 'NUMBER',
        value: volume.count,
        unit: 'events',
        providerMetadata: {
          ...metadata,
          windowHours: 24,
          simulation: true,
        },
      });
    }


    // Platform metrics belong to the Splunk index, not a customer.
    const addIndexMetric = (
      metricKey: string, value: number, unit: string, windowMinutes: number
    ) => {
      observations.push({
        externalResourceType: 'splunk_index',
        externalResourceId: this.index,
        metricKey,
        valueType: 'NUMBER',
        value,
        unit,
        observedAt: new Date(),
        providerMetadata: {
          provider: 'splunk',
          index: this.index,
          scope: 'INDEX',
          windowMinutes: windowMinutes || null,
          window: windowMinutes ? 'ROLLING' : 'CALENDAR_DAY',
          source: '_internal',
        },
      });
    };

    // Actual calendar-day license usage from Splunk's internal records.
    try {
      const rows = await this.client.exportSearch(
        buildLicenseUsageTodaySearch(this.index)
      );

      const samples = Number(rows[0]?.sampleCount ?? 0);
      const bytes = Number(rows[0]?.usageBytes);

      if (samples > 0 && Number.isFinite(bytes) && bytes >= 0) {
        addIndexMetric('splunk_license_bytes_today', bytes, 'bytes', 0);
      }
    } catch (error) {
      console.warn('Splunk license telemetry unavailable:', error);
    }


    // Licensed bytes by host, preserving unattributed volume separately.
    try {
      const rows = await this.client.exportSearch(
        buildHostLicenseUsageTodaySearch(this.index)
      );

      for (const row of rows) {
        const host = row.usageHost?.trim();
        const bytes = Number(row.usageBytes);
        const count = Number(row.sampleCount);

        if (!host || !Number.isFinite(bytes) ||
            bytes < 0 || !Number.isFinite(count) || count <= 0) {
          continue;
        }

        if (host === '__UNATTRIBUTED__') {
          addIndexMetric(
            'splunk_license_unattributed_bytes_today',
            bytes, 'bytes', 0
          );
          continue;
        }

        observations.push({
          externalResourceType: 'splunk_host',
          externalResourceId: host,
          metricKey: 'splunk_host_license_bytes_today',
          valueType: 'NUMBER',
          value: bytes,
          unit: 'bytes',
          observedAt: new Date(),
          providerMetadata: {
            provider: 'splunk',
            index: this.index,
            scope: 'HOST',
            source: '_internal',
            measurement: 'LICENSE_USAGE_LOG',
            attribution: 'HOST',
            window: 'CALENDAR_DAY',
          },
        });
      }
    } catch (error) {
      console.warn('Splunk host licensing unavailable:', error);
    }

    // Platform diagnostic logs. Counts are evidence, not incident verdicts.
    try {
      const rows = await this.client.exportSearch(
        'search index=_internal sourcetype=splunkd ' +
        'earliest=-15m latest=now ' +
        '| stats count as sampleCount ' +
        'count(eval(upper(log_level)="ERROR")) as errorCount ' +
        'count(eval(match(upper(log_level),"^WARN"))) as warningCount'
      );

      const samples = Number(rows[0]?.sampleCount ?? 0);
      const errors = Number(rows[0]?.errorCount);
      const warnings = Number(rows[0]?.warningCount);

      if (
        samples > 0 &&
        Number.isFinite(errors) &&
        Number.isFinite(warnings)
      ) {
        addIndexMetric('splunk_internal_log_samples_15m', samples, 'events', 15);
        addIndexMetric('splunk_internal_errors_15m', errors, 'events', 15);
        addIndexMetric('splunk_internal_warnings_15m', warnings, 'events', 15);
      }
    } catch (error) {
      console.warn('Splunk operational diagnostics unavailable:', error);
    }


    // Index-level ingestion evidence for operational assurance.
    const latestSeconds = Math.max(
      0,
      ...hosts.map(row => Number(row.lastTime))
        .filter(value => Number.isFinite(value) && value > 0)
    );

    if (latestSeconds > 0) {
      observations.push({
        externalResourceType: 'splunk_index',
        externalResourceId: this.index,
        metricKey: 'splunk_index_last_event_at',
        valueType: 'TIMESTAMP',
        value: new Date(latestSeconds * 1000),
        observedAt: new Date(),
        providerMetadata: {
          provider: 'splunk',
          index: this.index,
          scope: 'INDEX',
          simulation: true,
        },
      });
    }

    try {
      const rows = await this.client.exportSearch(
        `search index=${this.index} earliest=-15m latest=now ` +
        '| stats count as eventCount'
      );

      const count = Number(rows[0]?.eventCount);

      if (
        rows.length > 0 &&
        Number.isFinite(count) &&
        Number.isInteger(count) &&
        count >= 0
      ) {
        addIndexMetric(
          'splunk_index_event_count_15m',
          count,
          'events',
          15,
        );
      }
    } catch (error) {
      console.warn('Index ingestion measurement failed:', error);
    }


    // Measured indexing delay: Splunk _indextime minus event _time.
    // BOTSv3 replay timestamps are synthetic live arrival times.
    try {
      const rows = await this.client.exportSearch(
        `search index=${this.index} earliest=-15m latest=now ` +
        '| eval indexLagSeconds=if(_indextime>=_time,_indextime-_time,0) ' +
        '| stats count as sampleCount perc95(indexLagSeconds) as p95Seconds'
      );

      const samples = Number(rows[0]?.sampleCount ?? 0);
      const p95 = Number(rows[0]?.p95Seconds);

      if (
        samples > 0 &&
        Number.isFinite(p95) &&
        p95 >= 0
      ) {
        observations.push({
          externalResourceType: 'splunk_index',
          externalResourceId: this.index,
          metricKey: 'splunk_index_lag_p95_seconds_15m',
          valueType: 'NUMBER',
          value: p95,
          unit: 'seconds',
          observedAt: new Date(),
          providerMetadata: {
            provider: 'splunk',
            index: this.index,
            scope: 'INDEX',
            source: 'INDEXED_EVENTS',
            measurement: '_indextime_minus__time',
            percentile: 95,
            windowMinutes: 15,
            simulation: true,
          },
        });
      }
    } catch (error) {
      console.warn(
        `Index latency measurement unavailable for ${this.index}:`,
        error
      );
    }

    return observations;
  }



  async collectOperationalEvents(): Promise<NormalizedOperationalEvent[]> {
    try {
      const rows = await this.client.exportSearch(
        'search index=_internal sourcetype=splunkd ' +
        'earliest=-15m latest=now ' +
        '(log_level=ERROR OR log_level=WARN OR log_level=WARNING) ' +
        '| eval eventTs=tonumber(_time) ' +
        '| table eventTs host log_level component message _raw ' +
        '| head 200'
      );

      const events: NormalizedOperationalEvent[] = [];

      for (const row of rows) {
        const level = (row.log_level ?? '').toUpperCase();
        const timestamp = Number(row.eventTs);
        const raw = (row._raw ?? row.message ?? '').trim();

        if (
          !Number.isFinite(timestamp) ||
          timestamp <= 0 ||
          !raw
        ) continue;

        const eventId = createHash('sha256')
          .update([
            this.index,
            String(timestamp),
            row.host ?? '',
            raw,
          ].join('|'))
          .digest('hex');

        events.push({
          eventType: 'SPLUNK_DIAGNOSTIC',
          externalCode: level === 'ERROR'
            ? 'SPLUNK_INTERNAL_ERROR'
            : 'SPLUNK_INTERNAL_WARNING',
          message: (row.message?.trim() || raw).slice(0, 2000),
          observedAt: new Date(timestamp * 1000),
          metadata: {
            eventId,
            provider: 'splunk',
            index: this.index,
            logLevel: level,
            host: row.host ?? null,
            component: row.component ?? null,
            scope: 'SIEM_PLATFORM',
          },
        });
      }

      return events;
    } catch (error) {
      console.warn('Splunk diagnostics collection unavailable:', error);
      return [];
    }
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
