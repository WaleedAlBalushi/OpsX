import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Heading, Panel, since } from "../console/ui";
import { Go, Meter, Tag, toneOfCondition } from "../console/deck";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { ISSUE_TABS, ref, type Situation } from "./Situations";

// Issues & Investigations. Primary question: "What failed, and what should I open first?"
// One row per problem, with every alarm one click below. Owner APIs: GET /api/situations, /api/issues.

interface Alarm {
  id: string;
  title: string;
  condition: string;
  opened_at: string;
  closed_at: string | null;
  healthy_streak: number;
  recovery_needed: number;
  kind: string | null;
  customer_id: string | null;
  customer_name: string | null;
  connection_name: string | null;
  situation_id: string | null;
}
interface Row {
  key: string;
  to: string;
  title: string;
  sub: string;
  condition: string;
  customerId: string | null;
  customer: string;
  area: string;
  state: "active" | "recovering" | "resolved";
  opened: string;
  owner: string | null;
  alarms: Array<{ id: string; title: string; condition: string }>;
  summary: string | null;
  cause: { text: string; confirmed: boolean } | null;
  impact: number;
  recovery: { streak: number; needed: number } | null;
  closed: string | null;
}

const areaOf = (k: string | null | undefined) =>
  k === "aws"
    ? "AWS Operations"
    : k?.startsWith("telemetry") || k === "ingestion_allowance"
      ? "Telemetry"
      : "Splunk Operations";

// Median minutes from opening to verified recovery, for problems that closed in the window.
function medianRecovery(rows: Row[], cutoff: number): string | null {
  const m = rows
    .filter((r) => r.state === "resolved" && r.closed && new Date(r.opened).getTime() > cutoff)
    .map((r) => (new Date(r.closed!).getTime() - new Date(r.opened).getTime()) / 60_000)
    .sort((a, b) => a - b);
  if (!m.length) return null;
  const v = Math.round(m[Math.floor(m.length / 2)]!);
  return v < 60 ? `${v} min` : `${Math.floor(v / 60)} h ${v % 60} min`;
}

export function Issues() {
  const { scope, hours, tick } = useScope();
  const sit = useLoad(
    () =>
      api.get<{ situations: Situation[]; resolved: Situation[] }>(
        "/situations",
      ),
    [tick],
  );
  const iss = useLoad(
    () => api.get<{ open: Alarm[]; closed: Alarm[] }>("/issues"),
    [tick],
  );
  const [state, setState] = useState("active");
  const [severity, setSeverity] = useState("");
  const [area, setArea] = useState("");
  const [owner, setOwner] = useState("");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    const alarms = [...(iss.data?.open ?? []), ...(iss.data?.closed ?? [])];
    const byId = new Map(alarms.map((a) => [a.id, a]));
    const fromSituation = (s: Situation, resolved: boolean): Row => {
      const live = s.members.filter((m) => !m.closed_at);
      const recovering =
        !resolved &&
        live.length > 0 &&
        live.every((m) => (byId.get(m.id)?.healthy_streak ?? 0) > 0);
      return {
        key: s.id,
        to: `/issues/situations/${s.id}`,
        title: s.analysis.cause ?? s.title,
        sub: `${ref(s.id)} · ${s.members.length} alarm${s.members.length > 1 ? "s" : ""}`,
        condition: resolved ? "healthy" : s.condition,
        customerId: s.customer_id,
        customer: s.customer_name ?? "Shared Splunk",
        area: areaOf(
          byId.get(s.root_issue_id ?? "")?.kind ??
            byId.get(s.members[0]?.id)?.kind,
        ),
        state: resolved ? "resolved" : recovering ? "recovering" : "active",
        opened: s.opened_at,
        owner: s.assigned_to_name,
        alarms: s.members,
        summary: s.analysis.summary ?? null,
        cause: s.cause ? { text: s.cause, confirmed: true } : s.analysis.cause ? { text: s.analysis.cause, confirmed: false } : null,
        impact: s.analysis.potential?.total ?? s.analysis.impact?.length ?? 0,
        recovery: live.length ? { streak: Math.min(...live.map((m) => byId.get(m.id)?.healthy_streak ?? 0)), needed: byId.get(live[0]!.id)?.recovery_needed ?? 3 } : null,
        closed: s.closed_at,
      };
    };
    const grouped = new Set(
      [...(sit.data?.situations ?? []), ...(sit.data?.resolved ?? [])].flatMap(
        (s) => s.members.map((m) => m.id),
      ),
    );
    const loose = alarms
      .filter((a) => !grouped.has(a.id))
      .map((a): Row => ({
        key: a.id,
        to: `/issues/${a.id}`,
        title: a.title,
        sub: "Single alarm",
        condition: a.closed_at ? "healthy" : a.condition,
        customerId: a.customer_id,
        customer: a.customer_name ?? a.connection_name ?? "Shared Splunk",
        area: areaOf(a.kind),
        state: a.closed_at
          ? "resolved"
          : a.healthy_streak > 0
            ? "recovering"
            : "active",
        opened: a.opened_at,
        owner: null,
        alarms: [],
        summary: null,
        cause: null,
        impact: 0,
        recovery: a.closed_at ? null : { streak: a.healthy_streak, needed: a.recovery_needed },
        closed: a.closed_at,
      }));
    return [
      ...(sit.data?.situations ?? []).map((s) => fromSituation(s, false)),
      ...(sit.data?.resolved ?? []).map((s) => fromSituation(s, true)),
      ...loose,
    ];
  }, [sit.data, iss.data]);
  const scoped = rows.filter(
    (r) => !scope || r.customerId === scope || !r.customerId,
  );
  const cutoff = Date.now() - hours * 3_600_000;
  const q = text.trim().toLowerCase();
  const shown = scoped
    .filter((r) => r.state === state)
    .filter(
      (r) => r.state !== "resolved" || new Date(r.opened).getTime() > cutoff,
    )
    .filter((r) => !severity || r.condition === severity)
    .filter((r) => !area || r.area === area)
    .filter((r) => !owner || (r.owner ?? "") === owner)
    .filter(
      (r) =>
        !q ||
        [r.title, r.customer, ...r.alarms.map((a) => a.title)].some((x) =>
          x.toLowerCase().includes(q),
        ),
    )
    .sort(
      (a, b) =>
        Number(b.condition === "broken") - Number(a.condition === "broken") ||
        new Date(a.opened).getTime() - new Date(b.opened).getTime(),
    );
  const count = (s: string) => scoped.filter((r) => r.state === s).length;
  const owners = [
    ...new Set(scoped.flatMap((r) => (r.owner ? [r.owner] : []))),
  ];
  const loading = !sit.data || !iss.data;
  return (
    <>
      <Topbar crumbs={["Issues & Investigations"]} tabs={ISSUE_TABS} />
      <ErrorNote error={sit.error ?? iss.error} />
      <Heading
        title={
          count("active")
            ? `${count("active")} active problem${count("active") > 1 ? "s" : ""}`
            : "No active problems"
        }
        sub={`${scoped.filter((r) => r.state === "active" && !r.owner).length} not taken yet. Related alarms are grouped into one problem.`}
      />
      <Panel flush>
        <div className="cx-filters">
          <span className="cx-seg" role="group" aria-label="State">
            {(["active", "recovering", "resolved"] as const).map((s) => (
              <button
                key={s}
                type="button"
                className={state === s ? "on" : undefined}
                onClick={() => setState(s)}
              >
                {s[0].toUpperCase() + s.slice(1)} ({count(s)})
              </button>
            ))}
          </span>
          <select
            aria-label="Severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="">All conditions</option>
            <option value="broken">Broken</option>
            <option value="degraded">Degraded</option>
            <option value="unknown">Unknown</option>
          </select>
          <select
            aria-label="Area"
            value={area}
            onChange={(e) => setArea(e.target.value)}
          >
            <option value="">All areas</option>
            <option>Telemetry</option>
            <option>Splunk Operations</option>
          </select>
          <select
            aria-label="Assigned engineer"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">Anyone</option>
            {owners.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <input
            aria-label="Search issues"
            placeholder="Search host, log type, customer…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </Panel>
      {loading && <Loading />}
      {!loading && shown.length === 0 && state === "active" && (
        <div className="dk-calm" style={{ marginTop: 16 }}>
          <span className="dk-tag t-ok" aria-hidden="true">✓</span>
          <span>
            <strong>No active problems{scope ? " for this customer" : ""}.</strong>
            <span className="dk-note">
              {count("recovering")} recovering (waiting for enough healthy checks) · {scoped.filter((r) => r.state === "resolved" && new Date(r.opened).getTime() > cutoff).length} resolved in the last {hours === 168 ? "7 days" : `${hours} h`}
              {medianRecovery(scoped, cutoff) ? ` · median ${medianRecovery(scoped, cutoff)} from opening to verified recovery` : ""}.
              {" "}No problem open is not proof of health: see Blind Spots for what OpsX can't verify.
            </span>
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setState("resolved")}>History</button>
            <Go to="/telemetry/blindspots">Blind spots</Go>
          </span>
        </div>
      )}
      {!loading && shown.length === 0 && state !== "active" && (
        <p className="dk-note" style={{ padding: 14 }}>Nothing matches. Resolved problems follow the time window at the top.</p>
      )}
      <div className="dk-issuecards">
        {shown.map((r) => (
          <article key={r.key} className={`dk-src${r.state === "active" ? ` t-${r.condition === "broken" ? "bad" : "warn"}` : ""}`}>
            <span className="dk-cust-top">
              <span className="dk-src-id">
                <span className="dk-note">{r.customer} · {r.area}</span>
                <strong style={{ fontFamily: "var(--font)", fontSize: 15, fontWeight: 600, whiteSpace: "normal" }}>{r.title}</strong>
              </span>
              <Tag tone={r.state === "resolved" ? "ok" : r.state === "recovering" ? "info" : toneOfCondition(r.condition)}>
                {r.state === "resolved" ? "Recovered" : r.state === "recovering" ? "Recovering" : r.condition === "broken" ? "Broken" : r.condition === "degraded" ? "Degraded" : "Unknown"}
              </Tag>
            </span>
            {r.summary && !r.cause && <span className="dk-cust-line">{r.summary}</span>}
            {r.cause && (
              <span className="dk-cause">
                <span className="dk-label">{r.cause.confirmed ? "Cause, confirmed by an engineer" : "Probable cause, not confirmed"}</span>
                <span>{r.cause.text}</span>
              </span>
            )}
            <span className="dk-facts">
              <span><b>{since(r.opened)}</b>{r.state === "resolved" ? "Opened ago" : "Open for"}</span>
              <span><b>{r.alarms.length || 1}</b>Alarm{(r.alarms.length || 1) === 1 ? "" : "s"}</span>
              <span><b className={r.impact ? "t-warn" : undefined}>{r.impact}</b>May be affected</span>
            </span>
            {r.recovery && r.state !== "resolved" && (
              <span className="dk-cust-checks">
                <span className="dk-cust-row"><span>Recovery check</span><span className="mono">{r.recovery.streak} of {r.recovery.needed} healthy</span></span>
                <Meter percent={Math.min(100, (r.recovery.streak / Math.max(1, r.recovery.needed)) * 100)} tone="ok" label="Healthy checks toward verified recovery" />
              </span>
            )}
            {r.alarms.length > 1 && (
              <details className="dk-alarms">
                <summary>{r.alarms.length} alarms in this problem</summary>
                <ul className="dk-lines">
                  {r.alarms.map((a) => <li key={a.id}><Tag tone={toneOfCondition(a.condition)}>{a.condition === "broken" ? "Broken" : a.condition === "degraded" ? "Degraded" : "Unknown"}</Tag><Link to={`/issues/${a.id}`}>{a.title}</Link></li>)}
                </ul>
              </details>
            )}
            <span className="dk-cust-foot">
              <span className="dk-note">{r.owner ? `Taken by ${r.owner}` : r.state === "active" ? "Not taken yet" : r.closed ? `Closed ${since(r.closed)} ago` : ""}</span>
              <Go to={r.to}>{r.state === "active" ? "Investigate" : "Open"}</Go>
            </span>
          </article>
        ))}
      </div>
    </>
  );
}
