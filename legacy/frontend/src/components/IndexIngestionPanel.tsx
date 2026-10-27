import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson } from '../lib/api';

interface IndexItem {
  integrationId: string;
  indexName: string;
  customer: string;
  status: string;
  confidence: string;
  reason: string;
  eventCount15m: number | null;
  lastEventAt: string | null;
  thresholdMinutes: number;
  indexLagP95Seconds: number | null;
  evaluatedAt: string | null;
  issueId: string | null;
  delivery: {
    status: string;
    sampled: number;
    confirmed: number;
    unverifiable: number;
    checkedAt: string | null;
  };

}

export default function IndexIngestionPanel({
  integrationId,
}: {
  integrationId: string;
}) {
  const [indices, setIndices] = useState<IndexItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    const load = () => {
      getJson<{ indices: IndexItem[] }>(
        '/siem-index-ingestion', controller.signal
      ).then(data => {
        if (!controller.signal.aborted) {
          setIndices(data.indices);
          setLoaded(true);
          setError('');
        }
      }).catch(() => {
        if (!controller.signal.aborted)
          setError('Index ingestion evidence unavailable.');
      });
    };

    load();

    const timer = window.setInterval(load, 60000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  const item = indices.find(i => i.integrationId === integrationId);

  return (
    <section className="sa-panel">
      <div className="sa-section-head">
        <div>
          <h2>Index ingestion assurance</h2>
          <p>Indexed event flow for the selected customer · 15-minute window</p>
        </div>

        {item?.issueId && (
          <Link to={`/tickets/${item.issueId}`}>
            Investigate issue #{item.issueId}
          </Link>
        )}
      </div>

      {error && <p className="sa-error">{error}</p>}

      {!item ? (
        <p className="sa-empty">
          {!loaded
            ? 'Loading ingestion evidence...'
            : 'No active index-ingestion baseline for this integration.'}
        </p>
      ) : (
        <>
          <div className="sa-metrics">
            <article className="sa-metric">
              <span>Ingestion status</span>
              <strong>{item.status}</strong>
            </article>

            <article className="sa-metric">
              <span>Indexed events / 15m</span>
              <strong>{item.eventCount15m ?? 'Unavailable'}</strong>
            </article>

            <article className="sa-metric">
              <span>P95 indexing lag / 15m</span>
              <strong>
                {typeof item.indexLagP95Seconds === 'number'
                  ? `${item.indexLagP95Seconds.toFixed(1)} sec`
                  : 'Unavailable'}
              </strong>
            </article>

            <article className="sa-metric">
              <span>Evidence confidence</span>
              <strong>{item.confidence}</strong>
            </article>
          </div>

          <p>{item.reason}</p>

          <div className="sa-note" style={{
            padding: 14,
            border: '1px solid var(--shell-border)',
            borderRadius: 8,
            marginTop: 14,
          }}>
            <strong>HEC → Searchable Delivery Verification</strong>

            <p>
              {item.delivery.status === 'VERIFIED_SAMPLE'
                ? `${item.delivery.confirmed}/${item.delivery.sampled} sampled accepted events confirmed searchable`
                : item.delivery.status === 'NEEDS_REVIEW'
                  ? `${item.delivery.confirmed}/${item.delivery.sampled} confirmed — investigate unmatched IDs`
                  : `Evidence ${item.delivery.status.toLowerCase()}`}
            </p>

            <small>
              Last checked:{' '}
              {item.delivery.checkedAt
                ? new Date(item.delivery.checkedAt).toLocaleString()
                : 'Never'}
              {' · '}
              Unverifiable payloads: {item.delivery.unverifiable}
            </small>

            <p>
              Sample verification only. This does not establish
              complete ingestion or guarantee zero data loss.
            </p>
          </div>


          <p className="sa-note">
            {item.customer} · {item.indexName} ·
            Last indexed event:{' '}
            {item.lastEventAt
              ? new Date(item.lastEventAt).toLocaleString()
              : 'Unavailable'}
          </p>

          <p className="sa-note">
            Critical inactivity threshold: {item.thresholdMinutes} minutes.
            Indexing lag uses the difference between Splunk _indextime
            and event _time; it does not measure HEC acknowledgement delay.
            Measured using actual Splunk index searches.
            This is a BOTSv3 lab stream, not production ingestion.
            Shared Splunk server errors are not attributed to this customer.
          </p>
        </>
      )}
    </section>
  );
}
