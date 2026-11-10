import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Heading, Panel, since } from "../console/ui";
import { Go, Meter, Tag, toneOfCondition } from "../console/deck";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { ISSUE_TABS, ref, type Situation } from "./Situations";

// Issues & Investigations. Primary question: "What failed, and what should I open first?"
// Two-pane workspace (UI modernization Phase 4): the prioritized queue on the left (broken first, then oldest), the
// selected problem on the right (cause with its confidence, facts, recovery progress, alarms, next step). The selection
// is in the address (?sel=). The full investigation stays on its own page. Owner APIs: GET /api/situations, /api/issues.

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
  k?.startsWith("telemetry") || k === "ingestion_allowance"
    ? "Telemetry"
    : "Splunk Operations";

// Median minutes from opening to verified recovery, for problems that closed in the window.
function medianRecovery(rows: Row[], cutoff: number): string | null {
  const m = rows
    .filter(
      (r) =>
        r.state === "resolved" &&
        r.closed &&
        new Date(r.opened).getTime() > cutoff,
    )
    .map(
      (r) =>
        (new Date(r.closed!).getTime() - new Date(r.opened).getTime()) / 60_000,
    )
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
  const [params, setParams] = useSearchParams();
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
        cause: s.cause
          ? { text: s.cause, confirmed: true }
          : s.analysis.cause
            ? { text: s.analysis.cause, confirmed: false }
            : null,
        impact: s.analysis.potential?.total ?? s.analysis.impact?.length ?? 0,
        recovery: live.length
          ? {
              streak: Math.min(
                ...live.map((m) => byId.get(m.id)?.healthy_streak ?? 0),
              ),
              needed: byId.get(live[0]!.id)?.recovery_needed ?? 3,
            }
          : null,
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
        recovery: a.closed_at
          ? null
          : { streak: a.healthy_streak, needed: a.recovery_needed },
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
          <span className="dk-tag t-ok" aria-hidden="true">
            ✓
          </span>
          <span>
            <strong>
              No active problems{scope ? " for this customer" : ""}.
            </strong>
            <span className="dk-note">
              {count("recovering")} recovering (waiting for enough healthy
              checks) ·{" "}
              {
                scoped.filter(
                  (r) =>
                    r.state === "resolved" &&
                    new Date(r.opened).getTime() > cutoff,
                ).length
              }{" "}
              resolved in the last {hours === 168 ? "7 days" : `${hours} h`}
              {medianRecovery(scoped, cutoff)
                ? ` · median ${medianRecovery(scoped, cutoff)} from opening to verified recovery`
                : ""}
              . No problem open is not proof of health: see Blind Spots for what
              OpsX can't verify.
            </span>
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setState("resolved")}
            >
              History
            </button>
            <Go to="/telemetry/blindspots">Blind spots</Go>
          </span>
        </div>
      )}
      {!loading && shown.length === 0 && state !== "active" && (
        <p className="dk-note" style={{ padding: 14 }}>
          Nothing matches. Resolved problems follow the time window at the top.
        </p>
      )}
      {shown.length > 0 && (
        <IssueWorkspace
          rows={shown}
          sel={params.get("sel")}
          onSel={(k) => {
            const n = new URLSearchParams(params);
            n.set("sel", k);
            setParams(n, { replace: true });
          }}
        />
      )}
    </>
  );
}

const word = (r: Row) =>
  r.state === "resolved"
    ? "Recovered"
    : r.state === "recovering"
      ? "Recovering"
      : r.condition === "broken"
        ? "Broken"
        : r.condition === "degraded"
          ? "Degraded"
          : "Unknown";
const tone = (r: Row) =>
  r.state === "resolved"
    ? "ok"
    : r.state === "recovering"
      ? "info"
      : toneOfCondition(r.condition);

function IssueWorkspace({
  rows,
  sel,
  onSel,
}: {
  rows: Row[];
  sel: string | null;
  onSel: (key: string) => void;
}) {
  const cur = rows.find((r) => r.key === sel) ?? rows[0]!;
  // Arrow keys move through the queue, like a mail client.
  const move = (e: React.KeyboardEvent, i: number) => {
    const next =
      e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : -1;
    if (next < 0 || next >= rows.length) return;
    e.preventDefault();
    onSel(rows[next]!.key);
    (
      e.currentTarget.parentElement?.children[next] as HTMLElement | undefined
    )?.focus();
  };
  return (
    <div className="iw">
      <div
        className="iw-queue"
        role="listbox"
        aria-label="Problems, broken first"
      >
        {rows.map((r, i) => (
          <button
            key={r.key}
            type="button"
            role="option"
            aria-selected={r.key === cur.key}
            className={`iw-row${r.key === cur.key ? " on" : ""}`}
            onClick={() => onSel(r.key)}
            onKeyDown={(e) => move(e, i)}
          >
            <span className={`op-dot t-${tone(r)}`} aria-hidden="true" />
            <span className="iw-row-main">
              <strong>{r.title}</strong>
              <small>
                {r.customer} · {r.area} · {r.alarms.length || 1} alarm
                {(r.alarms.length || 1) === 1 ? "" : "s"}
              </small>
            </span>
            <span className="iw-row-end">
              <Tag tone={tone(r)}>{word(r)}</Tag>
              <time dateTime={r.opened}>{since(r.opened)}</time>
            </span>
          </button>
        ))}
      </div>
      <aside
        className="iw-inspector"
        aria-label={`Selected problem: ${cur.title}`}
      >
        <header>
          <span className="dk-note">
            {cur.customer} · {cur.area} · {cur.sub}
          </span>
          <h2>{cur.title}</h2>
          <Tag tone={tone(cur)}>{word(cur)}</Tag>
        </header>
        {cur.summary && !cur.cause && <p className="iw-text">{cur.summary}</p>}
        {cur.cause && (
          <section className="iw-cause">
            <span className="dk-label">
              {cur.cause.confirmed
                ? "Cause · confirmed by an engineer"
                : cur.cause.text === cur.title
                  ? "The title is OpsX's probable cause · not confirmed (hypothesis)"
                  : "Probable cause · not confirmed (hypothesis)"}
            </span>
            {cur.cause.text !== cur.title && <p>{cur.cause.text}</p>}
          </section>
        )}
        <dl className="op-facts">
          <div>
            <dt>{cur.state === "resolved" ? "Opened" : "Open for"}</dt>
            <dd>{since(cur.opened)}</dd>
            <span>
              {new Date(cur.opened).toLocaleString("en-GB", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <div>
            <dt>Alarms</dt>
            <dd>{cur.alarms.length || 1}</dd>
            <span>
              {cur.alarms.length > 1
                ? "grouped into this problem"
                : "single alarm"}
            </span>
          </div>
          <div>
            <dt>May be affected</dt>
            <dd className={cur.impact ? "t-warn" : undefined}>{cur.impact}</dd>
            <span>from the dependency map</span>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{cur.owner ?? "—"}</dd>
            <span>
              {cur.owner
                ? "taken"
                : cur.state === "active"
                  ? "not taken yet"
                  : cur.closed
                    ? `closed ${since(cur.closed)} ago`
                    : ""}
            </span>
          </div>
        </dl>
        {cur.recovery && cur.state !== "resolved" && (
          <section className="iw-recovery">
            <span className="dk-label">Recovery verification</span>
            <span className="dk-cust-row">
              <span>Healthy checks in a row</span>
              <span className="mono">
                {cur.recovery.streak} of {cur.recovery.needed}
              </span>
            </span>
            <Meter
              percent={Math.min(
                100,
                (cur.recovery.streak / Math.max(1, cur.recovery.needed)) * 100,
              )}
              tone="ok"
              label="Healthy checks toward verified recovery"
            />
          </section>
        )}
        {cur.alarms.length > 0 && (
          <section>
            <span className="dk-label">Alarms in this problem</span>
            <ul className="dk-lines">
              {cur.alarms.map((a) => (
                <li key={a.id}>
                  <Tag tone={toneOfCondition(a.condition)}>
                    {a.condition === "broken"
                      ? "Broken"
                      : a.condition === "degraded"
                        ? "Degraded"
                        : "Unknown"}
                  </Tag>
                  <Link to={`/issues/${a.id}`}>{a.title}</Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <footer className="iw-actions">
          <Link className="btn btn-primary" to={cur.to}>
            {cur.state === "active" ? "Open the investigation" : "Open"}
          </Link>
          <Link
            className="btn"
            to={`/changes/new?${new URLSearchParams({
              ...(cur.alarms[0]?.id
                ? { issueId: cur.alarms[0].id }
                : cur.sub === "Single alarm"
                  ? { issueId: cur.key }
                  : {}),
              title: cur.title,
            }).toString()}`}
          >
            Request a change
          </Link>
        </footer>
      </aside>
    </div>
  );
}
