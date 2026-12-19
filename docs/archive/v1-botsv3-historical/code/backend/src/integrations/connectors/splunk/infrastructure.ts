import { NormalizedObservation } from '../../core/connector';

type Row = Record<string, string>;
type Search = (query: string) => Promise<Row[]>;

export async function collectInfrastructure(
  search: Search,
  index: string,
): Promise<NormalizedObservation[]> {
  const rows = await search(`
    search index=${index} earliest=0 latest=now
    (
      sourcetype=vmstat OR sourcetype=df OR
      (sourcetype=aws:cloudwatch
        ("StatusCheckFailed" OR "UnHealthyHostCount"))
    )
    | sort 10001 - _time
    | eval observed_epoch=tonumber(_time), event_bucket=_bkt, event_address=_cd
    | table host source sourcetype observed_epoch event_bucket event_address _raw
  `);

  if (rows.length >= 10001) {
    throw new Error('Infrastructure batch exceeds limit; narrow the historical window.');
  }

  const observations: NormalizedObservation[] = [];

  for (const row of rows) {
    const observedAt = new Date(Number(row.observed_epoch) * 1000);
    if (!row.event_bucket || !row.event_address ||
        !row.observed_epoch || !Number.isFinite(observedAt.getTime())) {
      throw new Error('Infrastructure event lacks identity or timestamp.');
    }

    const metadata = {
      source: 'splunk',
      index,
      sourcetype: row.sourcetype,
      originalSource: row.source,
      mode: 'historical',
      eventId: JSON.stringify([index, row.event_bucket, row.event_address]),
    };

    const add = (
      resourceType: string,
      resourceId: string,
      metricKey: string,
      value: number,
      unit: string,
      extra: Record<string, unknown> = {},
    ) => {
      if (!resourceId || !Number.isFinite(value) || value < 0 ||
          (unit === '%' && value > 100)) {
        throw new Error(`Invalid ${metricKey} in ${row.sourcetype}`);
      }

      observations.push({
        externalResourceType: resourceType,
        externalResourceId: resourceId,
        metricKey,
        valueType: 'NUMBER',
        value,
        unit,
        observedAt,
        providerMetadata: { ...metadata, ...extra },
      });
    };

    const sourcetype = row.sourcetype.toLowerCase();

    if (sourcetype === 'vmstat') {
      const tokens = row._raw.trim().split(/\s+/);
      const firstValue = tokens.findIndex(token => /^\d/.test(token));
      const column = tokens.indexOf('memUsedPct');

      if (column < 0 || firstValue <= column ||
          !tokens[firstValue + column]) {
        throw new Error('Unrecognized vmstat memory format.');
      }

      add('host', row.host, 'memory_used_pct',
        Number(tokens[firstValue + column]), '%',
        { definition: 'Source-reported memUsedPct' });
    }

    if (sourcetype === 'df') {
      let found = false;
      for (const line of row._raw.split(/\r?\n/)) {
        const match = line.match(
          /^\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+([\d.]+)%\s+(.+?)\s*$/
        );
        if (!match) continue;
        found = true;
        const mount = match[7];

        add('filesystem', JSON.stringify([row.host, mount]),
          'disk_used_pct', Number(match[6]), '%',
          { host: row.host, mount, filesystem: match[1], filesystemType: match[2] });
      }

      if (!found) throw new Error('Unrecognized df filesystem format.');
    }

    if (sourcetype === 'aws:cloudwatch') {
      const data = JSON.parse(row._raw);
      const metrics: Record<string, string> = {
        StatusCheckFailed: 'ec2_status_check_failed_max',
        UnHealthyHostCount: 'unhealthy_target_count_max',
      };
      const metricKey = metrics[data.metric_name];
      if (!metricKey) continue;

      if (data.Unit !== 'Count' ||
          typeof data.Maximum !== 'number' ||
          typeof data.period !== 'number' || data.period <= 0 ||
          typeof data.SampleCount !== 'number' || data.SampleCount <= 0 ||
          !data.account_id || !data.metric_dimensions) {
        throw new Error('CloudWatch metric lacks required measurement details.');
      }

      // Preserve the full scope; do not mistake the collector host for an EC2 instance.
      const dimensions = String(data.metric_dimensions)
        .split(',').map(part => part.trim()).sort();
      const region = data.region ?? null;
      const scope = JSON.stringify([
        data.account_id, region, row.source, dimensions,
      ]);

      add('aws_metric_scope', scope, metricKey, data.Maximum, 'count', {
        accountId: data.account_id,
        region,
        dimensions,
        metricName: data.metric_name,
        statistic: 'Maximum',
        periodSeconds: data.period,
        sampleCount: data.SampleCount,
        minimum: data.Minimum,
        average: data.Average,
        resourceMapping: 'Full metric scope; resource mapping requires validation',
      });
    }
  }

  return observations;
}
