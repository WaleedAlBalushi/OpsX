import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Guide {
  findingKey: string;
  version: number;
  title: string;
  description: string | null;
  externalReference: string | null;
  steps: {
    order: number;
    instruction: string;
    reference: string | null;
  }[];
}

function GuideContent({ findingKey }: { findingKey: string }) {
  const [guide, setGuide] = useState<Guide | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    setGuide(null);
    setError('');

    async function load() {
      try {
        const result = await getJson<Guide>(
          `/troubleshooting/${encodeURIComponent(findingKey)}`,
          controller.signal,
        );
        if (active) setGuide(result);
      } catch (cause) {
        if (active) {
          setError(
            controller.signal.aborted
              ? 'Guide request timed out.'
              : cause instanceof Error ? cause.message : 'Guide unavailable.',
          );
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void load();

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [findingKey, attempt]);

  if (error) {
    return (
      <div role="alert">
        <p>{error}</p>
        <button onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </div>
    );
  }

  if (!guide) return <p role="status">Loading guide…</p>;

  return (
    <div className="guide-content">
      <h4>{guide.title}</h4>
      <p className="muted">{guide.description}</p>
      <ol className="guide-steps">
        {[...guide.steps].sort((a, b) => a.order - b.order).map((step) => (
          <li key={step.order} value={step.order}>
            <p>{step.instruction}</p>
            {step.reference && <p className="muted">{step.reference}</p>}
          </li>
        ))}
      </ol>
      {guide.externalReference && (
        <p className="muted">Reference: {guide.externalReference}</p>
      )}
      <p className="diagram-note">
        Guide version {guide.version} · Read-only guidance.
        OpsX does not execute these steps.
      </p>
    </div>
  );
}

export default function TroubleshootingGuide({
  findingKey,
}: {
  findingKey: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="troubleshooting">
      <button
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Hide troubleshooting' : 'View troubleshooting'}
      </button>
      {open && <GuideContent key={findingKey} findingKey={findingKey} />}
    </div>
  );
}
