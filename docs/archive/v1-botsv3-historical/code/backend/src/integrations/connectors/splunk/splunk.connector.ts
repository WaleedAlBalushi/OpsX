import { collectInfrastructure } from './infrastructure';
import { request } from 'node:https';
import {
  Connector,
  ConnectorCapability,
  NormalizedObservation,
} from '../../core/connector';

export class SplunkConnector implements Connector {
  readonly key = 'splunk';
  readonly capabilities: ConnectorCapability[] = [
    'TEST_CONNECTION',
    'COLLECT_OBSERVATIONS',
  ];

  constructor(private readonly config: Record<string, unknown> = {}) {}

  private search(search: string): Promise<Record<string, string>[]> {
    const baseUrl = process.env.SPLUNK_URL;
    const username = process.env.SPLUNK_USERNAME;
    const password = process.env.SPLUNK_PASSWORD;

    if (!baseUrl || !username || !password) {
      throw new Error('Missing SPLUNK_URL, SPLUNK_USERNAME or SPLUNK_PASSWORD');
    }

    const url = new URL('/services/search/v2/jobs/export', baseUrl);
    if (url.protocol !== 'https:') {
      throw new Error('SPLUNK_URL must use HTTPS');
    }

    const body = new URLSearchParams({
      search,
      output_mode: 'json',
    }).toString();

    return new Promise((resolve, reject) => {
      const req = request(url, {
        method: 'POST',
        auth: `${username}:${password}`,
        rejectUnauthorized: process.env.SPLUNK_ALLOW_SELF_SIGNED !== 'true',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
        },
      }, res => {
        const chunks: Buffer[] = [];
        let bytes = 0;

        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 10 * 1024 * 1024) {
            req.destroy(new Error('Splunk response exceeded 10 MB'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('error', reject);
        res.on('aborted', () => reject(new Error('Splunk response interrupted')));

        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`Splunk HTTP ${res.statusCode}`));
            return;
          }

          try {
            const rows: Record<string, string>[] = [];

            for (const line of Buffer.concat(chunks).toString('utf8').split('\n')) {
              if (!line.trim()) continue;
              const item = JSON.parse(line);

              if (item.messages?.some(
                (message: { type: string }) =>
                  ['ERROR', 'FATAL'].includes(message.type),
              )) {
                throw new Error('Splunk reported a search error');
              }

              if (item.result && item.preview !== true) {
                rows.push(item.result);
              }
            }

            resolve(rows);
          } catch (error) {
            reject(error);
          }
        });
      });

      const deadline = setTimeout(() => {
        req.destroy(new Error('Splunk search timed out after 60 seconds'));
      }, 60_000);

      req.on('close', () => clearTimeout(deadline));
      req.on('error', reject);
      req.end(body);
    });
  }


  async collectSourceReporting(asOf: string): Promise<NormalizedObservation[]> {
    const index = this.config.index;
    const evaluatedAt = new Date(asOf);

    if (this.config.mode !== 'historical' ||
        typeof index !== 'string' || !/^[A-Za-z0-9_-]+$/.test(index) ||
        !Number.isFinite(evaluatedAt.getTime()) || evaluatedAt.getTime() <= 0) {
      throw new Error('Invalid historical source-reporting configuration.');
    }

    const cutoff = Math.floor(evaluatedAt.getTime() / 1000);
    const rows = await this.search(`
      search index=${index} earliest=0 latest=${cutoff}
      | stats count AS event_count max(_time) AS last_seen by host
      | sort 0 host
      | table host event_count last_seen
    `);

    return rows.map(row => {
      const lastEventAt = new Date(Number(row.last_seen) * 1000);
      const eventCount = Number(row.event_count);

      if (!row.host || !row.last_seen ||
          !Number.isFinite(lastEventAt.getTime()) ||
          lastEventAt.getTime() >= cutoff * 1000 ||
          !Number.isInteger(eventCount) || eventCount < 1) {
        throw new Error('Invalid source-reporting search result.');
      }

      return {
        externalResourceType: 'host',
        externalResourceId: row.host,
        metricKey: 'last_event_at',
        valueType: 'TIMESTAMP',
        value: lastEventAt,
        observedAt: evaluatedAt,
        providerMetadata: {
          source: 'splunk',
          index,
          mode: 'historical',
          evaluationTime: evaluatedAt.toISOString(),
          windowStart: '1970-01-01T00:00:00.000Z',
          windowEndExclusive: evaluatedAt.toISOString(),
          eventCount,
          identityBasis: 'Splunk host field',
          eventId: JSON.stringify(['source-reporting', index, row.host, cutoff]),
        },
      };
    });
  }

  async testConnection(): Promise<boolean> {
    const rows = await this.search('| makeresults | eval connected=1 | table connected');
    return rows.some(row => String(row.connected) === '1');
  }

  async collectObservations(): Promise<NormalizedObservation[]> {
    const cpu = await this.collectCpuObservations();
    const infrastructure = await collectInfrastructure(
      query => this.search(query),
      this.config.index as string,
    );
    return [...cpu, ...infrastructure];
  }

  private async collectCpuObservations(): Promise<NormalizedObservation[]> {
    const index = this.config.index;
    if (typeof index !== 'string' || !/^[A-Za-z0-9_-]+$/.test(index)) {
      throw new Error('Configure a valid Splunk index');
    }

    // Initial adapter explicitly supports historical lab data only.
    if (this.config.mode !== 'historical') {
      throw new Error('This CPU adapter currently requires mode=historical');
    }

    const rows = await this.search(String.raw`
      search index=${index} sourcetype=cpu earliest=0 latest=now
      | rex field=_raw "(?m)^all\s+(?<cpu_user>[\d.]+)\s+(?<cpu_nice>[\d.]+)\s+(?<cpu_system>[\d.]+)\s+(?<cpu_iowait>[\d.]+)\s+(?<cpu_idle>[\d.]+)"
      | eval cpu_active_pct=round(tonumber(cpu_user)+tonumber(cpu_nice)+tonumber(cpu_system),2)
      | sort 1000 - _time
      | eval observed_epoch=tonumber(_time), event_bucket=_bkt, event_address=_cd
      | table host observed_epoch cpu_active_pct event_bucket event_address
    `);

    return rows.map(row => {
      const value = Number(row.cpu_active_pct);
      const observedAt = new Date(Number(row.observed_epoch) * 1000);

      if (
        !row.host || !row.cpu_active_pct || !row.observed_epoch ||
        !row.event_bucket || !row.event_address ||
        !Number.isFinite(value) || value < 0 || value > 100 ||
        !Number.isFinite(observedAt.getTime())
      ) {
        throw new Error('Invalid CPU observation returned by Splunk');
      }

      return {
        externalResourceType: 'host',
        externalResourceId: row.host,
        metricKey: 'cpu_active_pct',
        valueType: 'NUMBER',
        value,
        unit: '%',
        observedAt,
        providerMetadata: {
          source: 'splunk',
          eventId: JSON.stringify([index, row.event_bucket, row.event_address]),
          index,
          sourcetype: 'cpu',
          mode: 'historical',
        },
      };
    });
  }
}
