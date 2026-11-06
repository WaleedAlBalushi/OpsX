import { Visibility } from "../console/Visibility";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  DayStrip,
  KeyValues,
  Section,
  Segmented,
  StateBadge,
  toneOf,
} from "../kit";
import { ago } from "./Baseline";

// Customer · Assurance profile and Topology. Owner APIs: GET /api/customers/:id/profile, /topology.

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh",
  stale: "Stale",
  empty: "Empty result",
  integration_failed: "Integration failed",
  not_configured: "Not configured",
  never_observed: "Never observed",
};

interface Profile {
  customer: { id: string; name: string; status: string; timezone: string };
  areas: Record<
    "service" | "telemetry" | "infrastructure",
    { total: number; healthy: number; condition: string | null }
  >;
  steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
  }>;
  items: Array<{
    id: string;
    area: string;
    kind: string;
    label: string;
    subject: string;
    value: number;
    unit: string;
    connection_name: string | null;
    state: string;
    evidence: string | null;
    actual: string | null;
    explanation: string | null;
    evaluated_at: string | null;
    issue_id: string | null;
  }>;
  connections: Array<{
    id: string;
    name: string;
    kind: string;
    status: string;
    health: string | null;
  }>;
  openIssues: number;
  areaDays: Array<{
    area: string;
    day: string;
    healthy: number;
    total: number;
  }>;
  verifiedRecoveries: number;
}

const AREAS: Array<{
  key: "service" | "telemetry" | "infrastructure";
  title: string;
  to: string;
}> = [
  { key: "service", title: "Ingestion & SIEM", to: "/telemetry/licence" },
  { key: "telemetry", title: "Security & Telemetry", to: "/telemetry" },
  { key: "infrastructure", title: "Infrastructure", to: "/infrastructure" },
];
const ORDER = ["broken", "degraded", "unknown", "healthy", "none"];

export function AssuranceProfile({ customerId }: { customerId: string }) {
  const { data, error } = useLoad(
    () => api.get<Profile>(`/customers/${customerId}/profile`),
    [customerId],
  );
  const [all, setAll] = useState(false);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const items = [...data.items].sort(
    (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state),
  );
  const shown = all ? items : items.filter((i) => i.state !== "healthy");
  const last30 = Array.from({ length: 30 }, (_, n) => {
    const d = new Date(Date.now() - (29 - n) * 86_400_000);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: data.customer.timezone,
    }).format(d);
  });
  const strip = (area: string) =>
    last30.map((day) => {
      const r = data.areaDays.find((x) => x.area === area && x.day === day);
      return {
        day,
        value:
          r && r.total ? Math.round((r.healthy / r.total) * 1000) / 10 : null,
      };
    });
  const worst = (area: string) =>
    items.find(
      (i) =>
        i.area === area && ["broken", "degraded", "unknown"].includes(i.state),
    );
  const evaluated = data.items.filter((i) => i.state !== "none");
  const fresh = evaluated.filter((i) => i.evidence === "fresh");
  const n = (s: string) => evaluated.filter((i) => i.state === s).length;
  const conns = data.connections.filter((k) => k.kind === "splunk");
  const stages: Array<{ title: string; value: string; tone?: "bad" | "warn" }> =
    [
      {
        title: "Customer",
        value: `${data.customer.name} · ${data.customer.status}`,
      },
      {
        title: "Expectations",
        value: `${data.items.length} approved`,
      },
      {
        title: "Components",
        value: conns.length
          ? conns.map((k) => k.name).join(", ")
          : "no SIEM connected",
        tone: conns.length ? undefined : "bad",
      },
      {
        title: "Evidence",
        value: `${fresh.length} of ${evaluated.length} verifiable now`,
        tone: fresh.length < evaluated.length ? "warn" : undefined,
      },
      {
        title: "Results",
        value: `${n("healthy")} ok · ${n("broken") + n("degraded")} not · ${n("unknown")} ?`,
        tone: n("broken")
          ? "bad"
          : n("degraded") || n("unknown")
            ? "warn"
            : undefined,
      },
      {
        title: "Situation",
        value: data.openIssues ? `${data.openIssues} open` : "none open",
        tone: data.openIssues ? "bad" : undefined,
      },
      {
        title: "Recovery",
        value: data.verifiedRecoveries
          ? `${data.verifiedRecoveries} verified · 7 d`
          : data.openIssues
            ? "not verified yet"
            : "nothing to recover",
      },
    ];
  return (
    <>
      <div className="grid-kpi">
        {AREAS.map((a) => {
          const v = data.areas[a.key];
          const w = worst(a.key);
          const statement = !v.total
            ? "Not checked yet"
            : a.key === "telemetry"
              ? `${v.healthy} of ${v.total} sources reporting`
              : a.key === "infrastructure"
                ? `${v.healthy} of ${v.total} servers healthy`
                : `${v.healthy} of ${v.total} delivered`;
          return (
            <div key={a.key} className="card kpi2" style={{ gap: 12 }}>
              <span
                className="row"
                style={{ justifyContent: "space-between", gap: 8 }}
              >
                <span className="label">{a.title}</span>
                <StateBadge value={v.condition ?? "none"} />
              </span>
              <span style={{ fontSize: 20, fontWeight: 500 }}>{statement}</span>
              {a.key !== "infrastructure" ? (
                <DayStrip
                  days={strip(a.key)}
                  label={`${a.title}, last 30 days`}
                />
              ) : (
                <span className="muted small">
                  Health report and resources, read every 5 min
                </span>
              )}
              <span
                className="row small"
                style={{
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span className={w ? "tone-bad" : "muted"}>
                  {w
                    ? `${w.label}: ${w.actual ?? w.state}`
                    : v.total
                      ? "all fresh and Healthy"
                      : "—"}
                </span>
                {v.condition && v.condition !== "healthy" && (
                  <Link
                    className="why-link"
                    to={w?.issue_id ? `/issues/${w.issue_id}` : a.to}
                  >
                    Why? →
                  </Link>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <Section
        title="Assurance profile"
        sub="How this customer's promise is checked, step by step"
      >
        <div className="pipeline">
          {stages.map((st, i) => (
            <div key={st.title} className={`stage ${st.tone ?? ""}`}>
              <span className="num">{String(i + 1).padStart(2, "0")}</span>
              <strong style={{ fontSize: 14 }}>{st.title}</strong>
              <span
                className={`small ${st.tone ? `tone-${st.tone}` : "muted"}`}
              >
                {st.value}
              </span>
            </div>
          ))}
        </div>
      </Section>
      <Visibility customerId={customerId} />
      <Section
        title="Expectations"
        sub="Condition and evidence are two separate answers: a check can be Healthy only with fresh evidence."
        actions={
          <label className="check small">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />{" "}
            Show healthy ({items.filter((i) => i.state === "healthy").length})
          </label>
        }
      >
        {shown.length === 0 ? (
          <p className="muted small">
            {items.length
              ? "Every expectation is Healthy with fresh evidence."
              : "No approved expectations yet — see the Baseline tab."}
          </p>
        ) : (
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Expectation</th>
                  <th>Condition</th>
                  <th>Evidence</th>
                  <th>Latest</th>
                  <th>Source</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.label}
                      <div className="mono">{i.subject}</div>
                    </td>
                    <td>
                      <StateBadge
                        value={i.state}
                        label={i.state === "none" ? "Not checked" : undefined}
                      />
                    </td>
                    <td className="small">
                      {i.evidence ? (EVIDENCE[i.evidence] ?? i.evidence) : "—"}
                      <div className="muted">
                        {i.evaluated_at
                          ? `checked ${ago(i.evaluated_at)}`
                          : i.state === "none"
                            ? "change detection only"
                            : "waiting"}
                      </div>
                    </td>
                    <td className="small">
                      {i.actual ?? `expected ${i.value} ${i.unit}`}
                    </td>
                    <td className="small">
                      {i.connection_name ?? "entered manually"}
                    </td>
                    <td>
                      {["broken", "degraded", "unknown"].includes(i.state) && (
                        <Link
                          className="why-link"
                          to={i.issue_id ? `/issues/${i.issue_id}` : "/issues"}
                        >
                          Why? →
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

// --- Topology: "How does this customer's data travel, and where does it stop?" -------------------

interface Check {
  condition: string;
  actual: string | null;
}
interface Topology {
  customer: { id: string; name: string };
  connections: Array<{
    id: string;
    name: string;
    host: string;
    status: string;
    health: string | null;
    health_explanation: string | null;
  }>;
  indexes: Array<{
    connection_id: string;
    subject: string;
    events: number;
    last: string | null;
    check: Check | null;
    allowance: Check | null;
  }>;
  hosts: Array<{
    connection_id: string;
    index: string;
    name: string;
    events: number;
    last: string | null;
    check: Check | null;
  }>;
  sourcetypes: Array<{
    connection_id: string;
    index: string;
    name: string;
    events: number;
    check: Check | null;
  }>;
  monitors: Array<{ name: string; subject: string }>;
  issues: Array<{
    id: string;
    title: string;
    subject: string | null;
    connection_id: string | null;
  }>;
  recorded: Array<{
    id: string;
    kind: string;
    name: string;
    note: string | null;
  }>;
  logTypes: Array<{
    index: string;
    host: string;
    name: string;
    pattern: string | null;
    role: string | null;
    check: Check | null;
  }>;
}

const KNOWN = {
  monitored: "Monitored · live evidence",
  observed: "Observed · seen in Splunk, no check",
  configured: "Configured · recorded by a person, health unknown",
};

// The route logs take, apart from how resources relate. Stages Splunk can't see are recorded by a person and
// clearly marked: OpsX never shows a health state for them.
function LogPath({ data, reload }: { data: Topology; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const canEdit =
    role === "admin" || role === "soc_lead" || role === "engineer";
  const [name, setName] = useState("");
  const [kind, setKind] = useState("collector");
  const [err, setErr] = useState<unknown>(null);
  const id = data.customer.id;
  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      setName("");
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const watched = data.hosts.filter((h) => h.check).length;
  const stage = (title: string, sub: string, dashed = false) => (
    <div
      className="card small"
      style={{
        flex: "1 1 150px",
        padding: 10,
        borderStyle: dashed ? "dashed" : undefined,
      }}
    >
      <strong>{title}</strong>
      <div className="muted">{sub}</div>
    </div>
  );
  return (
    <Section
      title="How logs reach Splunk"
      sub="The route of the data. A dashed stage is known only because a person recorded it"
    >
      <ErrorNote error={err} />
      <div
        className="row"
        style={{ gap: 8, flexWrap: "wrap", alignItems: "stretch" }}
      >
        {stage(
          `${data.hosts.length} sources`,
          `${watched} monitored · ${data.hosts.length - watched} observed`,
        )}
        {data.recorded.map((r) => (
          <div key={r.id} style={{ flex: "1 1 150px", display: "flex" }}>
            {stage(r.name, `${r.kind} · health unknown`, true)}
            {canEdit && (
              <button
                className="btn btn-sm"
                aria-label={`Remove ${r.name}`}
                onClick={() =>
                  run(() => api.del(`/customers/${id}/dependencies/${r.id}`))
                }
              >
                ×
              </button>
            )}
          </div>
        ))}
        {data.connections.map((k) =>
          stage(k.name, `Splunk · ${k.health ?? "unknown"}`),
        )}
        {stage(
          `${data.indexes.length} index${data.indexes.length === 1 ? "" : "es"}`,
          data.indexes.map((x) => x.subject).join(", ") || "none seen",
        )}
      </div>
      {canEdit && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select
            aria-label="Kind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="collector">Collector</option>
            <option value="vpn">VPN</option>
            <option value="network">Network</option>
            <option value="other">Other</option>
          </select>
          <input
            aria-label="Name"
            placeholder="Name, for example Aster collector"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn btn-sm"
            disabled={!name.trim()}
            onClick={() =>
              run(() =>
                api.post(`/customers/${id}/dependencies`, {
                  kind,
                  name: name.trim(),
                }),
              )
            }
          >
            Record a stage
          </button>
        </div>
      )}
    </Section>
  );
}

const FILL: Record<string, string> = {
  healthy: "var(--ok)",
  degraded: "var(--warn)",
  broken: "var(--bad)",
};

export function CustomerTopology({ customerId }: { customerId: string }) {
  const { data, error, reload } = useLoad(
    () => api.get<Topology>(`/customers/${customerId}/topology`),
    [customerId],
  );
  // Opened from an issue: that resource is selected and its links stand out.
  const [params] = useSearchParams();
  const [sel, setSel] = useState<string | null>(params.get("focus"));
  const [mode, setMode] = useState<"deps" | "flow">("deps");
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  if (!data.connections.length)
    return (
      <p className="muted small">
        No Splunk connection for this customer yet, so OpsX cannot draw how the
        data travels.
      </p>
    );

  const HW = 200,
    HH = 36,
    GAP = 10,
    IW = 200,
    IH = 56,
    SW = 210,
    SH = 64;
  const X = { host: 20, index: 300, splunk: 580, opsx: 580 };
  const hostY = (i: number) => 120 + i * (HH + GAP);
  const height = Math.max(hostY(data.hosts.length) + 20, 400);
  const mid = (n: number, h: number) =>
    120 + Math.max(0, (height - 140 - n * (h + 30)) / 2);
  const indexY = (i: number) => mid(data.indexes.length, IH) + i * (IH + 30);
  const splunkY = (i: number) =>
    mid(data.connections.length, SH) + i * (SH + 30);
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const m = (x1 + x2) / 2;
    return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`;
  };
  const dot = (c: Check | null) =>
    FILL[c?.condition ?? ""] ?? "var(--muted-fg)";
  const pick = (id: string) => setSel(sel === id ? null : id);
  const keys = (id: string) => ({
    role: "button",
    tabIndex: 0,
    onClick: () => pick(id),
    onKeyDown: (e: React.KeyboardEvent) =>
      (e.key === "Enter" || e.key === " ") && pick(id),
    style: { cursor: "pointer" },
  });

  // Side panel for the selected box: what it is, what OpsX knows, and the evidence.
  let panel: {
    title: string;
    kind: string;
    state: string;
    rows: Array<[string, string]>;
    extra?: string[];
  } | null = null;
  if (sel?.startsWith("h:")) {
    const h = data.hosts.find((x) => `h:${x.index}/${x.name}` === sel)!;
    panel = {
      title: h.name,
      kind: "Host (sender)",
      state: h.check?.condition ?? "none",
      rows: [
        [
          "Reports to",
          data.hosts
            .filter((x) => x.name === h.name)
            .map((x) => x.index)
            .join(", "),
        ],
        ["How OpsX knows", h.check ? KNOWN.monitored : KNOWN.observed],
        ["Events · 24 h", Math.round(h.events).toLocaleString("en-US")],
        ["Last minute seen", h.last ? ago(h.last) : "—"],
        [
          "Check",
          h.check
            ? (h.check.actual ?? h.check.condition)
            : "not approved — no check",
        ],
      ],
      extra: data.logTypes
        .filter((l) => l.host === h.name && l.index === h.index)
        .map(
          (l) =>
            `${l.name} · ${l.role ?? "—"} · ${(l.pattern ?? "not learned").replace("_", " ")} · ${l.check?.condition ?? "no check"}`,
        ),
    };
  } else if (sel?.startsWith("i:")) {
    const x = data.indexes.find((i) => `i:${i.subject}` === sel)!;
    panel = {
      title: x.subject,
      kind: "Index (customer data)",
      state: x.check?.condition ?? "none",
      rows: [
        [
          "Hosts reporting here",
          String(data.hosts.filter((h) => h.index === x.subject).length),
        ],
        ["How OpsX knows", x.check ? KNOWN.monitored : KNOWN.observed],
        ["Events · 24 h", Math.round(x.events).toLocaleString("en-US")],
        [
          "Data keeps arriving",
          x.check ? (x.check.actual ?? x.check.condition) : "not approved",
        ],
        [
          "Daily allowance",
          x.allowance
            ? (x.allowance.actual ?? x.allowance.condition)
            : "not approved",
        ],
        [
          "Licence monitored by",
          data.monitors
            .filter((m) => m.subject === x.subject)
            .map((m) => m.name)
            .join(", ") || "—",
        ],
      ],
      extra: data.sourcetypes
        .filter((s) => s.index === x.subject)
        .map((s) => `${s.name} · ${s.check?.condition ?? "no check"}`),
    };
  } else if (sel?.startsWith("k:")) {
    const k = data.connections.find((c) => `k:${c.id}` === sel)!;
    panel = {
      title: k.name,
      kind: "Splunk server (SIEM)",
      state: k.health ?? "unknown",
      rows: [
        ["Host", k.host],
        [
          "Depends on it",
          `${data.indexes.filter((x) => x.connection_id === k.id).length} index(es), ${data.hosts.filter((h) => h.connection_id === k.id).length} sources`,
        ],
        ["Connection Doctor", k.status === "ok" ? "passed" : k.status],
        ["Health report", k.health_explanation ?? "not read yet"],
      ],
    };
  } else if (sel === "opsx") {
    panel = {
      title: "OpsX",
      kind: "Observer · read-only",
      state: "none",
      rows: [
        ["Reads", "Splunk REST 8089 (searches, health, settings)"],
        ["In the data path?", "No — if OpsX stops, data still flows"],
        ["Changes anything?", "No"],
      ],
    };
  }

  const needle = sel?.slice(2) ?? "";
  const related = (data.issues ?? []).filter(
    (i) =>
      sel &&
      (sel.startsWith("k:")
        ? i.connection_id === needle
        : i.subject?.startsWith(needle)),
  );
  // A host that lost an expected log type is not green, even while it still reports.
  const hostDot = (h: Topology["hosts"][number]) =>
    data.logTypes.some(
      (l) =>
        l.host === h.name &&
        l.index === h.index &&
        ["broken", "degraded"].includes(l.check?.condition ?? ""),
    )
      ? "var(--warn)"
      : dot(h.check);
  return (
    <div className="stack">
      <Segmented
        label="Topology view"
        value={mode}
        onChange={setMode}
        options={[
          { key: "deps", label: "Resource Dependencies" },
          { key: "flow", label: "Log Flow" },
        ]}
      />
      {mode === "flow" && <LogPath data={data} reload={reload} />}
      {mode === "deps" && (
        <div className="split">
          <Section
            className="main-col"
            title={`${data.customer.name} · Relationships`}
            sub="Which sources report to which index and Splunk. Click any box to see what depends on it."
            style={{ overflowX: "auto" }}
          >
            <svg
              className="diagram"
              viewBox={`0 0 820 ${height}`}
              style={{ minWidth: 620 }}
              role="img"
              aria-label={`${data.customer.name} topology: ${data.hosts.length} hosts send into ${data.indexes.length} index(es) on ${data.connections.length} Splunk server(s); OpsX reads only.`}
            >
              <text x={X.host} y={100} className="col">
                Senders · {data.hosts.length} hosts
              </text>
              <text x={X.index} y={100} className="col">
                Index
              </text>
              <text x={X.splunk} y={100} className="col">
                SIEM
              </text>
              {/* OpsX observer, outside the data path */}
              <g
                className={`node${sel === "opsx" ? " on" : ""}`}
                transform={`translate(${X.opsx},10)`}
                {...keys("opsx")}
                aria-label="OpsX observer"
              >
                <rect
                  width={SW}
                  height={50}
                  rx={10}
                  style={{ strokeDasharray: "4 3" }}
                />
                <text x={14} y={22} fontSize={13} fontWeight={600}>
                  OpsX · observer
                </text>
                <text x={14} y={39} className="sub">
                  reads only · not in the data path
                </text>
              </g>
              {data.connections.map((k, i) => (
                <path
                  key={`o${k.id}`}
                  d={`M${X.opsx + SW / 2},60 L${X.splunk + SW / 2},${splunkY(i)}`}
                  className="edge read"
                />
              ))}
              {data.hosts.map((h, i) => {
                const ix = data.indexes.findIndex((x) => x.subject === h.index);
                return ix < 0 ? null : (
                  <path
                    key={`e${h.index}${h.name}`}
                    d={curve(
                      X.host + HW,
                      hostY(i) + HH / 2,
                      X.index,
                      indexY(ix) + IH / 2,
                    )}
                    className="edge"
                    style={{
                      stroke:
                        h.check?.condition === "broken"
                          ? "var(--bad)"
                          : undefined,
                      strokeDasharray:
                        h.check?.condition === "broken" ? "4 4" : undefined,
                    }}
                  />
                );
              })}
              {data.indexes.map((x, i) => {
                const k = data.connections.findIndex(
                  (c) => c.id === x.connection_id,
                );
                return k < 0 ? null : (
                  <path
                    key={`s${x.subject}`}
                    d={curve(
                      X.index + IW,
                      indexY(i) + IH / 2,
                      X.splunk,
                      splunkY(k) + SH / 2,
                    )}
                    className="edge"
                  />
                );
              })}
              {data.hosts.map((h, i) => (
                <g
                  key={`${h.index}/${h.name}`}
                  className={`node${sel === `h:${h.index}/${h.name}` ? " on" : ""}`}
                  transform={`translate(${X.host},${hostY(i)})`}
                  {...keys(`h:${h.index}/${h.name}`)}
                  aria-label={`Host ${h.name}, ${h.check?.condition ?? "no check"}`}
                >
                  <rect width={HW} height={HH} rx={8} />
                  <circle cx={14} cy={HH / 2} r={5} fill={hostDot(h)} />
                  <text x={26} y={HH / 2 + 4} fontSize={12}>
                    {h.name.length > 24 ? `${h.name.slice(0, 23)}…` : h.name}
                  </text>
                </g>
              ))}
              {data.indexes.map((x, i) => (
                <g
                  key={x.subject}
                  className={`node${sel === `i:${x.subject}` ? " on" : ""}`}
                  transform={`translate(${X.index},${indexY(i)})`}
                  {...keys(`i:${x.subject}`)}
                  aria-label={`Index ${x.subject}`}
                >
                  <rect width={IW} height={IH} rx={10} />
                  <circle cx={14} cy={IH / 2} r={5} fill={dot(x.check)} />
                  <text x={26} y={24} fontSize={13} fontWeight={600}>
                    {x.subject}
                  </text>
                  <text x={26} y={42} className="sub">
                    {
                      data.sourcetypes.filter((s) => s.index === x.subject)
                        .length
                    }{" "}
                    log types · {Math.round(x.events).toLocaleString("en-US")} /
                    24 h
                  </text>
                </g>
              ))}
              {data.connections.map((k, i) => (
                <g
                  key={k.id}
                  className={`node${sel === `k:${k.id}` ? " on" : ""}`}
                  transform={`translate(${X.splunk},${splunkY(i)})`}
                  {...keys(`k:${k.id}`)}
                  aria-label={`Splunk ${k.name}, ${k.health ?? "unknown"}`}
                >
                  <rect width={SW} height={SH} rx={10} />
                  <circle
                    cx={14}
                    cy={SH / 2}
                    r={5}
                    fill={FILL[k.health ?? ""] ?? "var(--muted-fg)"}
                  />
                  <text x={26} y={26} fontSize={13} fontWeight={600}>
                    {k.name}
                  </text>
                  <text x={26} y={44} className="sub">
                    Splunk · health {k.health ?? "unknown"}
                  </text>
                </g>
              ))}
            </svg>
            <div className="legend">
              <span>── data flow found by discovery</span>
              <span style={{ color: "var(--bad)" }}>
                - - - source silent (Broken)
              </span>
              <span>- - - OpsX reads</span>
              <span>
                dot: green healthy · amber degraded · red broken · grey not
                checked
              </span>
            </div>
          </Section>
          <Section
            className="side-col"
            title={panel?.title ?? "Select a box"}
            sub={panel?.kind ?? "Senders, index, SIEM or OpsX"}
            actions={
              panel && (
                <StateBadge
                  value={panel.state}
                  label={panel.state === "none" ? "Not checked" : undefined}
                />
              )
            }
          >
            {panel ? (
              <>
                <KeyValues rows={panel.rows} />
                {panel.extra && panel.extra.length > 0 && (
                  <details>
                    <summary className="small">
                      Log types ({panel.extra.length})
                    </summary>
                    <ul
                      className="small"
                      style={{ margin: "6px 0 0", paddingLeft: 18 }}
                    >
                      {panel.extra.map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {related.map((i) => (
                  <Link key={i.id} className="small" to={`/issues/${i.id}`}>
                    {i.title} →
                  </Link>
                ))}
                {related.length === 0 && (
                  <span className="small muted">No open issue on this.</span>
                )}
              </>
            ) : (
              <p className="muted small">
                Every box and line comes from discovery on this customer's own
                Splunk. Nothing is drawn that OpsX has not seen.
              </p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
