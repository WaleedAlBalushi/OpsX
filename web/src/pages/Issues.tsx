import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Heading, Metric, Panel, Pill, since, toneFor } from "../console/ui";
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
}

const areaOf = (k: string | null | undefined) =>
  k?.startsWith("telemetry") || k === "ingestion_allowance"
    ? "Telemetry"
    : "SIEM & Infrastructure";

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
        sub="Related alarms stay grouped as one problem. Every alarm keeps its own evidence."
      />
      <div className="cx-metrics">
        <Metric
          label="Active"
          value={count("active")}
          state={count("active") ? "broken" : "healthy"}
        />
        <Metric
          label="Recovering"
          value={count("recovering")}
          note="Waiting for healthy checks"
          state={count("recovering") ? "degraded" : "healthy"}
        />
        <Metric
          label="Resolved"
          value={count("resolved")}
          note="Kept in history"
          state="healthy"
        />
        <Metric
          label="Not taken"
          value={scoped.filter((r) => r.state === "active" && !r.owner).length}
          note="Nobody assigned"
          state="unknown"
        />
      </div>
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
            <option>SIEM & Infrastructure</option>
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
        <div className="cx-row cx-rowhead">
          <span />
          <span>Problem</span>
          <span>Customer</span>
          <span>Condition</span>
          <span>Open for</span>
          <span>Area · owner</span>
        </div>
        {loading && <Loading />}
        {!loading && shown.length === 0 && (
          <p className="small muted" style={{ padding: 14 }}>
            Nothing matches. Resolved problems follow the time window at the
            top.
          </p>
        )}
        {shown.map((r) => (
          <div key={r.key}>
            <Link className="cx-row" to={r.to}>
              <span className={`bar cx-${toneFor(r.condition)}`} />
              <span>
                <strong>{r.title}</strong>
                <small>{r.sub}</small>
              </span>
              <span>{r.customer}</span>
              <span>
                <Pill
                  state={r.condition}
                  label={r.state === "recovering" ? "Recovering" : undefined}
                />
              </span>
              <span className="mono">{since(r.opened)}</span>
              <span>
                {r.area}
                <small style={{ display: "block" }}>
                  {r.owner ?? "Not assigned"}
                </small>
              </span>
            </Link>
            {r.alarms.length > 1 && (
              <div className="cx-alarms">
                <button
                  type="button"
                  className="cx-expand"
                  onClick={() => setOpen(open === r.key ? null : r.key)}
                >
                  {open === r.key ? "Hide" : "Show"} {r.alarms.length} alarms
                </button>
                {open === r.key &&
                  r.alarms.map((a) => (
                    <Link key={a.id} to={`/issues/${a.id}`}>
                      <span>{a.title}</span>
                      <Pill state={a.condition} />
                    </Link>
                  ))}
              </div>
            )}
          </div>
        ))}
      </Panel>
    </>
  );
}
