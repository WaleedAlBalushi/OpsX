import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Panel, since } from "./ui";

// Investigation: evidence from every source on one time axis, so an engineer can compare observations. Sources that aren't
// connected are shown as such. Lining up in time supports a hypothesis and never confirms a cause.

interface Lane {
  at: string;
  state: string;
}
interface Evidence {
  from: string;
  to: string;
  minutes: number;
  started: string;
  ended: string | null;
  lanes: { reach: Lane[]; own: Lane[]; related: Lane[] };
  lastGoodRead: string | null;
  events: Array<{ at: string; what: string; to: string }>;
  before: { total: number; healthy: number; actual: string | null } | null;
  after: { total: number; healthy: number; actual: string | null } | null;
  awsConnected: boolean;
}

const clock = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const CELL_WORD: Record<string, string> = {
  healthy: "Fine",
  degraded: "Degraded",
  broken: "Broken",
  unknown: "Unknown",
};

function LaneRow({ label, lane, e }: { label: string; lane: Lane[]; e: Evidence }) {
  const from = new Date(e.from).getTime();
  const step = e.minutes * 60_000;
  const count = Math.max(1, Math.ceil((new Date(e.to).getTime() - from) / step));
  const cells: Array<string | undefined> = Array.from({ length: count });
  for (const p of lane) {
    const i = Math.floor((new Date(p.at).getTime() - from) / step);
    cells[Math.min(count - 1, Math.max(0, i))] = p.state;
  }
  const start = ((new Date(e.started).getTime() - from) / (count * step)) * 100;
  return (
    <div className="hm-row">
      <span className="hm-label">{label}</span>
      <div className="hm-mark">
        <div
          className="hm-cells"
          style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
          role="img"
          aria-label={`${label}: ${lane.length ? `${lane.filter((l) => l.state !== "healthy").length} periods not fine` : "no evidence in this period"}`}
        >
          {cells.map((c, i) => (
            <span
              key={i}
              className={`hm-cell ${c ?? ""}`}
              title={`${clock(new Date(from + i * step).toISOString())}: ${c ? CELL_WORD[c] : "No evidence"}`}
            />
          ))}
        </div>
        <i style={{ left: `${start}%` }} />
      </div>
    </div>
  );
}

const share = (p: Evidence["before"]) =>
  !p || !p.total ? "No checks in this period" : `${p.healthy} of ${p.total} checks healthy${p.actual ? ` · latest: ${p.actual}` : ""}`;

export function EvidenceTimeline({ issueId }: { issueId: string }) {
  const { data: e, error } = useLoad(
    () => api.get<Evidence>(`/issues/${issueId}/evidence`),
    [issueId],
  );
  if (error) return <ErrorNote error={error} />;
  if (!e) return null;
  return (
    <div className="cx-grid2" style={{ alignItems: "start" }}>
      <Panel
        title="Aligned evidence"
        sub={`Each square is ${e.minutes} min. The teal line marks when the problem started. Hatched means no evidence.`}
        flush
      >
        <div className="hm">
          <LaneRow label="OpsX could read Splunk" lane={e.lanes.reach} e={e} />
          <LaneRow label="This check" lane={e.lanes.own} e={e} />
          <LaneRow label="Related sources" lane={e.lanes.related} e={e} />
          {["EC2 status", "CloudWatch alarms", "AWS changes"].map((a) => (
            <div key={a} className="hm-row">
              <span className="hm-label">{a}</span>
              <span className="hm-off">{e.awsConnected ? "Not collected yet" : "Not connected"}</span>
            </div>
          ))}
          <div className="hm-row">
            <span />
            <div className="hm-axis">
              <span>{clock(e.from)}</span>
              <span>{clock(e.to)}</span>
            </div>
          </div>
        </div>
        <div className="cx-body">
          <p className="muted small" style={{ margin: 0 }}>
            Last successful read of Splunk: {e.lastGoodRead ? `${since(e.lastGoodRead)} ago`.replace("now ago", "now") : "none recorded"}. AWS evidence
            unavailable means its state is unknown, not that the server is down.
          </p>
        </div>
      </Panel>
      <Panel title="Before and after" sub="The same check around the problem. Recovery still needs fresh healthy checks.">
        <div className="tp-row small">
          <strong>2 h before it started</strong>
          <span className="muted">{share(e.before)}</span>
        </div>
        <div className="tp-row small">
          <strong>{e.ended ? "2 h after recovery" : "After recovery"}</strong>
          <span className="muted">{e.ended ? share(e.after) : "Not recovered yet"}</span>
        </div>
        <h3 className="tp-h">Events in this period</h3>
        {e.events.length === 0 && <p className="muted small" style={{ margin: 0 }}>None recorded.</p>}
        {e.events.slice(0, 10).map((v, i) => (
          <div key={i} className="tp-row small">
            <span className="muted">{clock(v.at)}</span>
            <Link to={v.to}>{v.what}</Link>
          </div>
        ))}
      </Panel>
    </div>
  );
}
