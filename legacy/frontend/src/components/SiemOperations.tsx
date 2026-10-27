import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Integration {
  id: string;
  name: string;
  indexName: string;
  licenseStatus: string;
  licenseMB24h: number | null;
  diagnosticsStatus: string;
  logSamples15m: number | null;
  errors15m: number | null;
  warnings15m: number | null;
}

export default function SiemOperations() {
  const [data, setData] = useState<Integration[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    async function load() {
      controller?.abort();
      const request = new AbortController();
      controller = request;

      try {
        const response = await getJson<{ integrations: Integration[] }>(
          '/siem-operations', request.signal
        );

        if (active && !request.signal.aborted) {
          setData(response.integrations);
          setError('');
        }
      } catch {
        if (active && !request.signal.aborted) {
          setError('SIEM operations data unavailable.');
        }
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 30000);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section>
      <div className="soc-infra-section">
        <div>
          <h2>Splunk Operational Telemetry</h2>
          <p className="muted">
            Reported license usage and internal platform diagnostics.
          </p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="soc-infra-grid">
        {data.map(item => (
          <article className="soc-asset" key={item.id}>
            <h3>{item.name}</h3>
            <p className="muted">Index: {item.indexName}</p>

            <div className="soc-asset-footer">
              <div>
                <span>License usage / 24h</span>
                <strong>
                  {item.licenseMB24h === null
                    ? 'Unknown'
                    : `${item.licenseMB24h.toFixed(3)} MB`}
                </strong>
              </div>
              <div>
                <span>Errors / 15m</span>
                <strong>{item.errors15m ?? 'Unknown'}</strong>
              </div>
              <div>
                <span>Warnings / 15m</span>
                <strong>{item.warnings15m ?? 'Unknown'}</strong>
              </div>
              <div>
                <span>Diagnostic log samples</span>
                <strong>{item.logSamples15m ?? 'Unknown'}</strong>
              </div>
            </div>

            <p className="muted">
              License: {item.licenseStatus} ·
              Diagnostics: {item.diagnosticsStatus}
            </p>
          </article>
        ))}
      </div>

      {!data.length && !error && (
        <p className="muted">No active Splunk integration found.</p>
      )}

      <p className="soc-infra-disclaimer">
        Reported license usage is index-wide, not customer-specific.
        Platform log errors and warnings require classification before
        being treated as actionable incidents.
      </p>
    </section>
  );
}
