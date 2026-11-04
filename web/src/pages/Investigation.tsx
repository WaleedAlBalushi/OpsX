import { useState } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote } from "../ui";
import { Doctor } from "./Connections";

// The read-only playbook OpsX ran for an issue: its steps and a plain conclusion.

export interface InvestigationData {
  playbook: string;
  title: string;
  steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
    fix?: string;
    query?: string;
    offPath?: boolean;
  }>;
  conclusion: string;
  ranAt: string;
  // Splunk's own log around the start; `onPath` is set by the issue API (data path or not).
  log?: {
    connectionId: string;
    connection: string;
    errorLines: number;
    top: Array<{
      id: string;
      level: string;
      component: string;
      area: string;
      harm: string;
      pattern: string;
      count: number;
      onPath?: boolean;
    }>;
  };
}

export function Investigation({
  issue,
  onDone,
}: {
  issue: {
    id: string;
    title: string;
    customer_id: string | null;
    investigation: InvestigationData | null;
  };
  onDone: () => void;
}) {
  const role = useAuth().me?.user.role;
  const canRun = role === "admin" || role === "soc_lead" || role === "engineer";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inv = issue.investigation;
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/issues/${issue.id}/investigate`);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const change = new URLSearchParams({
    issueId: issue.id,
    title: issue.title,
    ...(issue.customer_id ? { customerId: issue.customer_id } : {}),
  });
  return (
    <div className="stack" style={{ gap: 6, marginTop: 6 }}>
      {inv && (
        <p className="small">
          <strong>OpsX investigated:</strong> {inv.conclusion}
        </p>
      )}
      {inv && inv.steps.length > 0 && (
        <details>
          <summary className="small">
            Playbook "{inv.title}" · {inv.steps.length} steps · ran{" "}
            {when(inv.ranAt)}
          </summary>
          <div style={{ marginTop: 8 }}>
            <Doctor checks={inv.steps} />
          </div>
        </details>
      )}
      <ErrorNote error={error} />
      {canRun && (
        <span className="row" style={{ gap: 8 }}>
          <button className="btn btn-sm" disabled={busy} onClick={run}>
            {busy
              ? "Investigating…"
              : inv
                ? "Investigate again"
                : "Investigate"}
          </button>
          <Link className="btn btn-sm" to={`/changes/new?${change}`}>
            Request a change
          </Link>
        </span>
      )}
    </div>
  );
}
