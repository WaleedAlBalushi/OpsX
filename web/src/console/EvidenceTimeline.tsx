import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Block, Disclosure } from "./ds";
import { since } from "./ui";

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
  afterMinutes: number | null;
  verifiedBy: Array<{ at: string; condition: string }>;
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

const useEvidence = (issueId: string) =>
  useLoad(() => api.get<Evidence>(`/issues/${issueId}/evidence`), [issueId]);

export function EvidenceLanes({ issueId }: { issueId: string }) {
  const { data: e, error } = useEvidence(issueId);
  if (error) return <ErrorNote error={error} />;
  if (!e) return null;
  return (
    <Block
      title="Aligned evidence"
      note={`Each square is ${e.minutes} min. The teal line marks the start. Hatched means no evidence.`}
    >
      <div className="ds-group-card">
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
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Last successful read of Splunk: {e.lastGoodRead ? `${since(e.lastGoodRead)} ago`.replace("now ago", "now") : "none recorded"}. Lining up in time supports a hypothesis. It doesn't confirm a cause.
      </p>
      {e.events.length > 0 && (
        <Disclosure title="Events in this period" note={`${e.events.length} recorded`}>
          {e.events.map((v, i) => (
            <div key={i} className="tp-row small">
              <span className="muted">{clock(v.at)}</span>
              <Link to={v.to}>{v.what}</Link>
            </div>
          ))}
        </Disclosure>
      )}
    </Block>
  );
}

export function BeforeAfter({ issueId, needed }: { issueId: string; needed: number }) {
  const { data: e, error } = useEvidence(issueId);
  if (error) return <ErrorNote error={error} />;
  if (!e) return null;
  const streak = e.verifiedBy.slice(0, needed);
  const healthy = streak.filter((x) => x.condition === "healthy").length;
  return (
    <Block title="Before and after" note="The same check around the problem">
      <dl className="inv-facts">
        <div>
          <dt>2 hours before it started</dt>
          <dd>{share(e.before)}</dd>
        </div>
        {e.ended && (
          <div>
            <dt>Checks that verified recovery</dt>
            <dd>
              {healthy} of the last {streak.length} checks before closing were healthy
              {streak.length ? `, ${clock(streak[streak.length - 1]!.at)} to ${clock(streak[0]!.at)}` : ""}
            </dd>
          </div>
        )}
        <div>
          <dt>Since recovery</dt>
          <dd>
            {!e.ended
              ? "Not recovered yet"
              : e.after?.total
                ? share(e.after)
                : `No checks yet in the ${e.afterMinutes ?? 0} minutes since it closed. The next scheduled check adds one.`}
          </dd>
        </div>
      </dl>
      {e.ended && e.after && e.after.total > e.after.healthy && (
        <p className="small" style={{ margin: 0 }}>
          {e.after.total - e.after.healthy} check{e.after.total - e.after.healthy > 1 ? "s" : ""} after recovery weren't healthy.
          Recovery was verified at the time it closed. If the condition fails again, OpsX opens a new problem rather than
          reopening this one.
        </p>
      )}
    </Block>
  );
}
