import { useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope, useScope } from "../scope";
import { usePortfolio } from "../portfolio";
import { AllowanceEditor } from "./AllowanceEditor";
import { AllowanceView, type Allowance } from "./LicenceView";
import { LevelEditor, levelLabel } from "./LevelEditor";
import {
  toneOf,
  Bars,
  Distribution,
  FactStrip,
  LimitBar,
  Progress,
  Section,
  StateBadge,
  Topbar,
  dayLabel,
} from "../kit";
import { ago } from "./Baseline";
import { duration, firstSentence, readResult, siemVerdict } from "../facts";
import type { UsageWhy } from "./Why";

// Telemetry area: Sources · Ingestion & licence · SIEM health (one tab bar, as in the design canvas).

export const TELEMETRY_TABS = [
  { label: "Sources", to: "/telemetry" },
  { label: "Ingestion & licence", to: "/telemetry/licence" },
  { label: "SIEM health", to: "/telemetry/siem" },
  { label: "Delivery check", to: "/telemetry/delivery" },
];

interface Row {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_status: string;
  timezone: string;
  kind: string;
  subject: string;
  value: number;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  detail:
    | ({ silentMinutes?: number; late?: boolean } & Record<string, unknown>)
    | null;
  evaluated_at: string | null;
  stale: boolean | null;
  maintenance?: boolean;
  issue_id?: string | null;
  sensitivity?: string | null;
  late_minutes?: number | null;
  note?: string | null;
  log_role?: "security" | "health" | null;
  log_pattern?: string | null;
}

const KIND: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Log type",
  telemetry_logtype: "Expected log type",
  telemetry_volume: "Volume within normal",
  telemetry_quality: "On time and well-formed",
  telemetry_forwarder: "Forwarder connected",
};
interface Waiting {
  id: string;
  customer_id: string;
  customer_name: string;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  note: string | null;
  sensitivity: string | null;
  exception_level?: string | null;
}

// Telemetry checks proposed by discovery (reporting levels and visibility gaps) and waiting for a person: review and approve them in one go.
// Devices whose normal pauses do not fit their level: a person keeps the level (the device must meet it) or approves
// a documented exception. Never in "Approve all"; pick one or several, one decision and one reason (each source is
// still versioned and audited on its own).
function ExceptionDecisions({
  items,
  onDone,
}: {
  items: Waiting[];
  onDone: () => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((x) => picked.has(x.id));
  const allPicked = chosen.length === items.length;
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const decide = async (decision: "keep" | "exception") => {
    setBusy(true);
    setErr(null);
    try {
      await api.post("/baseline/exceptions", {
        ids: chosen.map((x) => x.id),
        decision,
        reason,
      });
      setPicked(new Set());
      setReason("");
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const ok = chosen.length > 0 && reason.trim().length >= 5 && !busy;
  return (
    <div className="stack" style={{ gap: 6, marginTop: 6 }}>
      <span
        className="row"
        style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}
      >
        <label className="row" style={{ gap: 6, alignItems: "center" }}>
          <input
            type="checkbox"
            checked={allPicked}
            onChange={() =>
              setPicked(allPicked ? new Set() : new Set(items.map((x) => x.id)))
            }
          />
          Select all
        </label>
        <span className="muted">{chosen.length} selected</span>
        <input
          aria-label="Reason for the selected sources"
          placeholder="Reason (required), e.g. BOTSv3 replay, bursty lab data — or ticket 1234"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          style={{ flex: 1, minWidth: 200, height: 30 }}
        />
        <button
          className="btn btn-sm btn-primary"
          disabled={!ok}
          onClick={() => decide("keep")}
        >
          Keep device level ({chosen.length})
        </button>
        <button
          className="btn btn-sm"
          disabled={!ok}
          onClick={() => decide("exception")}
        >
          Approve exception ({chosen.length})
        </button>
      </span>
      <ErrorNote error={err} />
      {items.map((x) => (
        <div
          key={x.id}
          className="row"
          style={{
            gap: 8,
            alignItems: "flex-start",
            borderTop: "1px solid var(--border)",
            paddingTop: 6,
          }}
        >
          <input
            type="checkbox"
            aria-label={`Select ${x.subject}`}
            checked={picked.has(x.id)}
            onChange={() => toggle(x.id)}
            style={{ marginTop: 3 }}
          />
          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <strong>{x.customer_name}</strong> · {KIND[x.kind]} ·{" "}
            <span className="mono">{x.subject}</span> ·{" "}
            <strong>
              {levelLabel(x.sensitivity)} → exception{" "}
              {levelLabel(x.exception_level ?? null)}
            </strong>
            {x.note ? (
              <details>
                <summary className="muted">Why</summary>
                <span className="muted">{x.note}</span>
              </details>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}

function WaitingVisibility({ onApproved }: { onApproved: () => void }) {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const canDecide = lead || role === "engineer";
  const { scope } = useScope();
  const w = useLoad(
    () =>
      api.get<Waiting[]>(
        `/baseline/visibility${scope ? `?customerId=${scope}` : ""}`,
      ),
    [scope],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const all = w.data ?? [];
  const exceptions = all.filter((x) => x.exception_level);
  const list = all.filter((x) => !x.exception_level);
  if (!all.length) return null;
  const done = () => {
    w.reload();
    onApproved();
  };
  const approve = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post("/baseline/visibility/approve", {
        customerId: scope ?? undefined,
      });
      done();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const customers = [...new Set(all.map((x) => x.customer_name))];
  // Expected log types, grouped by log type: one decision can cover the same log type on many hosts.
  const byType = new Map<string, Waiting[]>();
  for (const x of list.filter((x) => x.kind === "telemetry_logtype")) {
    const st = x.subject.slice(x.subject.indexOf("|") + 1);
    byType.set(st, [...(byType.get(st) ?? []), x]);
  }
  const approveSome = async (ids: string[]) => {
    setBusy(true);
    setErr(null);
    try {
      for (const id of ids) await api.post(`/baseline/${id}/approve`, {});
      done();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="alert alert-warn small stack" style={{ gap: 8 }}>
      {list.length > 0 && (
        <>
          <span className="row" style={{ gap: 10, alignItems: "center" }}>
            <strong>
              {list.length} telemetry check{list.length > 1 ? "s" : ""} waiting
              for approval
            </strong>
            <span className="muted">· {customers.join(", ")}</span>
            {lead ? (
              <button
                className="btn btn-sm btn-primary"
                style={{ marginLeft: "auto" }}
                disabled={busy}
                onClick={approve}
              >
                {busy ? "Approving…" : `Approve all ${list.length}`}
              </button>
            ) : (
              <span className="muted" style={{ marginLeft: "auto" }}>
                A SOC lead or admin approves them
              </span>
            )}
          </span>
          {byType.size > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <span className="muted">
                Expected log types, by log type (event-driven ones are never
                proposed):
              </span>
              {[...byType.entries()].map(([st, xs]) => (
                <span
                  key={st}
                  className="row"
                  style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}
                >
                  <span className="mono">{st}</span>
                  <span className="muted">
                    on{" "}
                    {xs
                      .map((x) =>
                        x.subject.slice(
                          x.subject.indexOf("/") + 1,
                          x.subject.indexOf("|"),
                        ),
                      )
                      .join(", ")}
                  </span>
                  {lead && (
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => approveSome(xs.map((x) => x.id))}
                    >
                      Approve{" "}
                      {xs.length > 1 ? `these ${xs.length}` : "this one"}
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
          <details>
            <summary>Review what will be approved</summary>
            <div className="stack" style={{ gap: 4, marginTop: 6 }}>
              {list.map((x) => (
                <span key={x.id}>
                  <strong>{x.customer_name}</strong> · {KIND[x.kind]} ·{" "}
                  <span className="mono">{x.subject.replace("|", " · ")}</span>{" "}
                  ·{" "}
                  {x.sensitivity
                    ? `Level ${levelLabel(x.sensitivity)}, ${x.value} min`
                    : `${x.value} ${x.unit}`}
                  {x.note ? <span className="muted"> — {x.note}</span> : null}
                </span>
              ))}
            </div>
          </details>
        </>
      )}
      {exceptions.length > 0 && (
        <details open>
          <summary>
            <strong>
              {exceptions.length} exception{exceptions.length > 1 ? "s" : ""}{" "}
              need a decision
            </strong>{" "}
            — the device's level is kept unless a person approves an exception
            (never in “Approve all”)
          </summary>
          {canDecide ? (
            <ExceptionDecisions items={exceptions} onDone={done} />
          ) : (
            <span className="muted">
              An engineer, SOC lead or admin decides them.
            </span>
          )}
        </details>
      )}
      <ErrorNote error={err} />
    </div>
  );
}

// Checks about data that stops completely; the others are visibility gaps (too little, late, mis-timed, lost forwarder).
const SILENCE = ["telemetry_index", "telemetry_host", "telemetry_sourcetype"];
const ORDER = ["broken", "degraded", "unknown", "healthy", "not_watched"];
const state = (r: Row) =>
  r.sensitivity === "not_watched"
    ? "not_watched"
    : !r.condition || r.stale
      ? "unknown"
      : r.condition;
// Reporting words for silence checks: Reporting · Late, needs a check · Not reporting.
const REPORTING: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late",
  broken: "Not reporting",
};
// What the row shows: maintenance, never-seen and not-watched are told apart from plain Unknown.
const shownState = (r: Row): { value: string; label?: string } =>
  r.sensitivity === "not_watched"
    ? { value: "unknown", label: "Not watched" }
    : r.maintenance
      ? { value: "unknown", label: "Maintenance" }
      : !r.condition
        ? { value: "unknown", label: "Never seen" }
        : {
            value: state(r),
            label: SILENCE.includes(r.kind) ? REPORTING[state(r)] : undefined,
          };

function exportCsv(rows: Row[]) {
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    [
      "Source",
      "Kind",
      "Index",
      "Customer",
      "Condition",
      "Latest",
      "Threshold (min)",
      "Checked at",
    ]
      .map(q)
      .join(","),
    ...rows.map((r) =>
      [
        nameOf(r),
        KIND[r.kind],
        r.subject.split("/")[0],
        r.customer_name,
        shownState(r).label ?? state(r),
        r.actual,
        r.value,
        r.evaluated_at,
      ]
        .map(q)
        .join(","),
    ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/csv" }),
  );
  a.download = `opsx-host-reporting-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}
const nameOf = (r: Row) =>
  r.kind === "telemetry_index"
    ? r.subject
    : r.subject.slice(r.subject.indexOf("/") + 1).replace("|", " · ");

// --- Expected log types: "Is each host still sending all the security data it should?" ----------------

interface Learned {
  customer_id: string;
  subject: string;
  pattern: "steady" | "regular" | "mostly_steady" | "event_driven" | "learning";
  why: string | null;
  role: string | null;
  last_bucket: string | null;
}
const pairOf = (subject: string) => {
  const at = subject.indexOf("/");
  const value = subject.slice(at + 1);
  const bar = value.indexOf("|");
  return {
    index: subject.slice(0, at),
    host: value.slice(0, bar),
    sourcetype: value.slice(bar + 1),
  };
};
const PATTERN: Record<string, string> = {
  event_driven: "event-driven · silence proves nothing",
  learning: "still learning",
  steady: "steady · not approved",
  regular: "regular batch · not approved",
  mostly_steady: "mostly steady · not approved",
};
// "seen for 3 of the 7 days needed" → shown on the chip, so the reason is visible without hovering.
const patternText = (l: { pattern: string; why: string | null }) =>
  l.pattern === "learning" && l.why
    ? `still learning · ${l.why}`
    : (PATTERN[l.pattern] ?? l.pattern);
// One host's state from its approved log types: Broken = security visibility lost (or the host sends nothing),
// Degraded = partial reporting or Late, Healthy = every approved log type arriving.
function hostState(rows: Row[]): { value: string; label: string } {
  const st = rows.map(state);
  if (st.includes("broken"))
    return {
      value: "broken",
      label: rows.some((r) => r.detail?.hostSending === false)
        ? "Sends nothing"
        : "Security lost",
    };
  if (st.includes("degraded"))
    return {
      value: "degraded",
      label: rows.some((r) => state(r) === "degraded" && !r.detail?.late)
        ? "Partial reporting"
        : "Late",
    };
  if (st.includes("unknown")) return { value: "unknown", label: "Unknown" };
  if (st.every((x) => x === "not_watched"))
    return { value: "unknown", label: "Not watched" };
  return { value: "healthy", label: "All arriving" };
}

function ExpectedLogTypes({
  rows,
  onEdit,
}: {
  rows: Row[];
  onEdit: (r: Row) => void;
}) {
  const inScope = useInScope();
  const learned = useLoad(() => api.get<Learned[]>("/telemetry/log-types"));
  const approved = new Set(rows.map((r) => `${r.customer_id}|${r.subject}`));
  const hosts = new Map<string, { rows: Row[]; other: Learned[] }>();
  const keyOf = (customer: string, subject: string) => {
    const p = pairOf(subject);
    return `${customer}|${p.index}/${p.host}`;
  };
  for (const r of rows) {
    const k = keyOf(r.customer_id, r.subject);
    hosts.set(k, {
      rows: [...(hosts.get(k)?.rows ?? []), r],
      other: hosts.get(k)?.other ?? [],
    });
  }
  // Learned but not watched: shown next to the host's watched log types, so nothing is silently left out.
  const unwatched = new Map<string, Learned[]>();
  for (const l of learned.data ?? []) {
    if (
      !inScope(l.customer_id) ||
      approved.has(`${l.customer_id}|${l.subject}`)
    )
      continue;
    const k = keyOf(l.customer_id, l.subject);
    const h = hosts.get(k);
    if (h) h.other.push(l);
    else unwatched.set(k, [...(unwatched.get(k) ?? []), l]);
  }
  const unwatchedHosts = unwatched.size;
  const notWatched = [...unwatched.values()].flat();
  const byPattern = (p: string) =>
    notWatched.filter((l) => l.pattern === p).length;
  const list = [...hosts.entries()]
    .map(([k, h]) => ({ k, ...h, state: hostState(h.rows) }))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.state.value) - ORDER.indexOf(b.state.value) ||
        a.k.localeCompare(b.k),
    );
  if (!list.length && !unwatchedHosts) return null;
  const lost = list.filter((h) => h.state.value === "broken").length;
  const partial = list.filter((h) => h.state.value === "degraded").length;
  const attention = list.filter((h) => h.state.value !== "healthy");
  const healthy = list.filter((h) => h.state.value === "healthy");
  const table = (items: typeof list) => (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>Host</th>
            <th>Customer</th>
            <th>Security visibility</th>
            <th>Log types</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((h) => {
            const first = h.rows[0];
            const p = pairOf(first.subject);
            const issue = h.rows.find((r) => r.issue_id)?.issue_id;
            return (
              <tr key={h.k}>
                <td>
                  <span className="mono">{p.host}</span>
                  <div className="muted small">{p.index}</div>
                </td>
                <td className="small">{first.customer_name}</td>
                <td>
                  <StateBadge {...h.state} />
                </td>
                <td>
                  <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {h.rows.map((r) => {
                      const st = state(r);
                      const silent = r.detail?.silentMinutes;
                      const word =
                        st === "not_watched"
                          ? "not watched"
                          : st === "healthy"
                            ? "arriving"
                            : st === "unknown"
                              ? "unknown"
                              : r.detail?.late
                                ? `late ${duration(Number(silent ?? 0))}`
                                : `missing ${duration(Number(silent ?? 0))}`;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          className={`chip tone-${st === "not_watched" ? "muted" : toneOf(st)}`}
                          title={`${r.log_role === "health" ? "Health" : "Security"} log · ${r.log_pattern ?? "approved"} · Not reporting after ${r.value} min — edit level or role`}
                          onClick={() => onEdit(r)}
                        >
                          {pairOf(r.subject).sourcetype} · {word}
                          {r.log_role === "health" ? " · health" : ""}
                        </button>
                      );
                    })}
                    {h.other.map((l) => (
                      <span
                        key={l.subject}
                        className="chip"
                        title={l.why ?? undefined}
                        style={{ opacity: 0.75 }}
                      >
                        {pairOf(l.subject).sourcetype} · {patternText(l)}
                      </span>
                    ))}
                  </span>
                </td>
                <td>
                  {h.state.value !== "healthy" && issue && (
                    <Link className="why-link" to={`/issues/${issue}`}>
                      Why? →
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <Section
      title={
        lost || partial
          ? [
              lost && `${lost} host${lost > 1 ? "s" : ""} lost security data`,
              partial &&
                `${partial} host${partial > 1 ? "s" : ""} partly reporting`,
            ]
              .filter(Boolean)
              .join(" · ")
          : list.length
            ? `Expected log types arriving on all ${list.length} hosts`
            : "No expected log types approved yet"
      }
      sub="A host can keep reporting while its traffic or threat logs have stopped. Event-driven log types are listed, never judged by silence."
    >
      {attention.length > 0 && table(attention)}
      {healthy.length > 0 &&
        (attention.length ? (
          <details>
            <summary className="small">
              Hosts with every expected log type arriving ({healthy.length})
            </summary>
            {table(healthy)}
          </details>
        ) : (
          table(healthy)
        ))}
      {unwatchedHosts > 0 && (
        <details>
          <summary className="small">
            {unwatchedHosts} {list.length ? "more " : ""}host
            {unwatchedHosts > 1 ? "s" : ""} learned, none of their log types
            watched yet —{" "}
            {[
              byPattern("steady") +
                byPattern("regular") +
                byPattern("mostly_steady") &&
                `${byPattern("steady") + byPattern("regular") + byPattern("mostly_steady")} with a reliable pattern, not approved`,
              byPattern("event_driven") &&
                `${byPattern("event_driven")} event-driven (never proposed)`,
              byPattern("learning") &&
                `${byPattern("learning")} still learning (7 days of history needed)`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </summary>
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Host</th>
                  <th>Log types and why they are not watched</th>
                </tr>
              </thead>
              <tbody>
                {[...unwatched.entries()]
                  .sort((a, b) => a[0].localeCompare(b[0]))
                  .map(([k, ls]) => {
                    const p = pairOf(ls[0].subject);
                    return (
                      <tr key={k}>
                        <td>
                          <span className="mono">{p.host}</span>
                          <div className="muted small">{p.index}</div>
                        </td>
                        <td>
                          <span
                            className="row"
                            style={{ gap: 6, flexWrap: "wrap" }}
                          >
                            {ls.map((l) => (
                              <span
                                key={l.subject}
                                className="chip"
                                title={l.why ?? undefined}
                                style={{ opacity: 0.8 }}
                              >
                                {pairOf(l.subject).sourcetype} ·{" "}
                                {patternText(l)}
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <ErrorNote error={learned.error} />
    </Section>
  );
}

// --- Sources: "Is every expected source sending?" ----------------------------------------------

export function TelemetrySources() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Row[]>("/telemetry"));
  const error = all.error;
  const data = all.data?.filter((r) => inScope(r.customer_id, true));
  const [showHealthy, setShowHealthy] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const logTypes = (data ?? []).filter((r) => r.kind === "telemetry_logtype");
  const gaps = (data ?? [])
    .filter(
      (r) =>
        r.kind.startsWith("telemetry_") &&
        !SILENCE.includes(r.kind) &&
        r.kind !== "telemetry_logtype",
    )
    .sort(
      (a, b) =>
        ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) ||
        a.subject.localeCompare(b.subject),
    );
  const sources = (data ?? [])
    .filter((r) => SILENCE.includes(r.kind))
    .sort(
      (a, b) =>
        ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) ||
        a.subject.localeCompare(b.subject),
    );
  const n = (s: string) => sources.filter((r) => state(r) === s).length;
  const shown = showHealthy
    ? sources
    : sources.filter(
        (r) => state(r) !== "healthy" && state(r) !== "not_watched",
      );
  const watched = sources.filter((r) => state(r) !== "not_watched");
  const tz = sources[0]?.timezone;
  return (
    <>
      <Topbar crumbs={["Telemetry", "Sources"]} tabs={TELEMETRY_TABS} />
      <PageHead
        title="Host Reporting"
        sub={`Every expected source, per host and log type${tz ? ` · ${tz}` : ""}. Stopped logs ≠ host down.`}
        actions={
          sources.length > 0 && (
            <button
              className="btn btn-primary"
              onClick={() => exportCsv(sources)}
            >
              Export .csv
            </button>
          )
        }
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && <WaitingVisibility onApproved={all.reload} />}
      {data && sources.length === 0 && (
        <Empty
          icon={<Radio size={22} />}
          title="No expected sources yet"
          action={
            <Link className="btn" to="/customers">
              Approve a baseline
            </Link>
          }
        >
          Run discovery on a customer's Splunk and approve its hosts and log
          types on the Baseline tab.
        </Empty>
      )}
      {sources.length > 0 && (
        <>
          <Section
            title={
              n("broken")
                ? `${n("broken")} of ${watched.length} sources not reporting`
                : n("degraded")
                  ? `${n("degraded")} of ${watched.length} sources late`
                  : n("unknown")
                    ? `${n("unknown")} of ${watched.length} sources cannot be checked now`
                    : `All ${watched.length} sources reporting`
            }
            sub="Late = later than its usual rhythm (needs a check) · Not reporting = silent past its level's limit"
            actions={
              <span className="muted small">
                Critical and High every minute, others every 5 min
              </span>
            }
          >
            <Distribution
              parts={[
                { label: "Reporting", n: n("healthy"), tone: "ok" },
                { label: "Late", n: n("degraded"), tone: "warn" },
                { label: "Not reporting", n: n("broken"), tone: "bad" },
                { label: "Unknown", n: n("unknown"), tone: "muted" },
              ]}
            />
            {n("not_watched") > 0 && (
              <p className="muted small">
                {n("not_watched")} source(s) not watched at the customer's
                request — listed under “Show all”, never counted as covered.
              </p>
            )}
          </Section>
          <Section
            title={showHealthy ? "All sources" : "Needs attention"}
            actions={
              <label className="check small">
                <input
                  type="checkbox"
                  checked={showHealthy}
                  onChange={(e) => setShowHealthy(e.target.checked)}
                />{" "}
                Show all ({sources.length})
              </label>
            }
          >
            {shown.length === 0 ? (
              <p className="muted small">
                Every source is sending within its threshold.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Customer</th>
                      <th>Level</th>
                      <th>Condition</th>
                      <th>Last event</th>
                      <th>Late · not reporting</th>
                      <th>Silence vs allowed</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const silent = r.detail?.silentMinutes;
                      return (
                        <tr key={r.id}>
                          <td>
                            <span className="mono">{nameOf(r)}</span>
                            <div className="muted small">
                              {KIND[r.kind]}
                              {r.kind !== "telemetry_index" &&
                                ` · ${r.subject.split("/")[0]}`}
                            </div>
                          </td>
                          <td className="small">{r.customer_name}</td>
                          <td>
                            <button
                              type="button"
                              className="chip"
                              title="Edit level"
                              onClick={() => setEditing(r)}
                            >
                              {levelLabel(r.sensitivity ?? null)} ✎
                            </button>
                          </td>
                          <td>
                            <StateBadge {...shownState(r)} />
                          </td>
                          <td className="small">
                            {r.actual ?? "—"}
                            <div className="muted">
                              checked {ago(r.evaluated_at)}
                            </div>
                          </td>
                          <td className="small">
                            {r.sensitivity === "not_watched"
                              ? "—"
                              : `${r.late_minutes ? `${r.late_minutes} · ` : ""}${r.value} min`}
                          </td>
                          <td style={{ minWidth: 120 }}>
                            {typeof silent === "number" ? (
                              <Progress
                                percent={(silent / r.value) * 100}
                                tone={
                                  silent > r.value
                                    ? "bad"
                                    : silent > r.value * 0.7
                                      ? "warn"
                                      : "ok"
                                }
                              />
                            ) : (
                              <span className="muted small">not measured</span>
                            )}
                          </td>
                          <td>
                            {state(r) !== "healthy" && (
                              <Link
                                className="why-link"
                                to={
                                  r.issue_id
                                    ? `/issues/${r.issue_id}`
                                    : "/issues"
                                }
                              >
                                Why? →
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
      {data && <ExpectedLogTypes rows={logTypes} onEdit={setEditing} />}
      {editing && (
        <LevelEditor
          item={{
            id: editing.id,
            name: nameOf(editing),
            customer: editing.customer_name,
            sensitivity: editing.sensitivity ?? null,
            value: editing.value,
            role:
              editing.kind === "telemetry_logtype"
                ? (editing.log_role ?? "security")
                : null,
          }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            all.reload();
          }}
        />
      )}
      {data && (
        <Section
          title="Visibility gaps"
          sub="Data still arrives, but too little, too late, mis-timed or unparsed, or a forwarder lost"
        >
          {gaps.length === 0 ? (
            <p className="muted small">
              No volume, data-quality or forwarder checks approved yet.
              Discovery proposes them (volume once an index has 3 days of
              history); approve them here or on the customer's Baseline tab.
            </p>
          ) : (
            <div className="flush-table">
              <table>
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Condition</th>
                    <th>Measured</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {gaps.map((r) => {
                    const st = state(r);
                    const rd = readResult({ ...r, condition: st });
                    return (
                      <tr key={r.id}>
                        <td>
                          <span className="mono">{r.subject}</span>
                          <div className="muted small">
                            {KIND[r.kind]} · {r.customer_name}
                          </div>
                        </td>
                        <td>
                          <StateBadge {...shownState(r)} />
                        </td>
                        <td style={{ minWidth: 260 }}>
                          <div style={{ fontWeight: 500 }}>
                            {r.condition ? rd.verdict : "Not checked yet"}
                          </div>
                          {rd.limit && (
                            <LimitBar
                              {...rd.limit}
                              compact
                              tone={
                                st === "healthy"
                                  ? "ok"
                                  : st === "unknown"
                                    ? "muted"
                                    : undefined
                              }
                            />
                          )}
                          <div className="muted small">
                            {[
                              rd.limit?.label,
                              r.evaluated_at &&
                                `checked ${ago(r.evaluated_at)}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          {st !== "healthy" && (
                            <Link
                              className="why-link"
                              to={
                                r.issue_id ? `/issues/${r.issue_id}` : "/issues"
                              }
                            >
                              Why? →
                            </Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}
    </>
  );
}

// --- Ingestion & licence: "Is each customer inside their approved daily volume?" --------------

interface Licence {
  customer: { id: string; name: string; timezone: string };
  allowances: Allowance[];
}

// All customers: today's use of every allowance on one screen, closest to the limit first.
type Editing = { customerId: string; index?: string; used?: number | null };

function LicenceSummary() {
  const { rows, error, reload } = usePortfolio();
  const { setScope } = useScope();
  const [editing, setEditing] = useState<Editing | null>(null);
  if (error) return <ErrorNote error={error} />;
  if (!rows) return <Loading />;
  const list = [...rows].sort(
    (a, b) =>
      (b.licence?.percent ?? -1) - (a.licence?.percent ?? -1) ||
      a.name.localeCompare(b.name),
  );
  const measured = rows.filter((r) => r.licence?.percent != null);
  const over = measured.filter((r) => r.licence!.condition === "broken");
  const near = measured.filter((r) => r.licence!.condition === "degraded");
  return (
    <>
      <section className="card stack verdict">
        <div className="meta">
          <StateBadge
            value={
              !measured.length
                ? "unknown"
                : over.length
                  ? "broken"
                  : near.length
                    ? "degraded"
                    : "healthy"
            }
          />
          <span>
            {measured.length} of {rows.length} customers measured now
          </span>
        </div>
        <h1>
          {!measured.length
            ? "Today's usage is not known yet"
            : over.length
              ? `${over.length} customer${over.length > 1 ? "s" : ""} over the allowance`
              : near.length
                ? `${near.length} customer${near.length > 1 ? "s" : ""} close to the limit`
                : "Every customer inside the allowance"}
        </h1>
        <FactStrip
          facts={[
            { label: "Over the allowance", value: String(over.length) },
            {
              label: "Close to the limit",
              value: String(near.length),
              note: "80% or more",
            },
            {
              label: "No allowance approved",
              value: String(rows.filter((r) => !r.licence).length),
              note: "cannot be judged",
            },
          ]}
        />
      </section>
      <Section
        title="Every customer today"
        sub="Closest to the limit first · from each customer's own Splunk licence log · the day starts at the customer's midnight"
      >
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th style={{ minWidth: 220 }}>Used today</th>
                <th>Condition</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const l = r.licence;
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <strong>{r.name}</strong>
                      <div className="muted small mono">{l?.index ?? "—"}</div>
                    </td>
                    <td>
                      {l?.usedMib != null ? (
                        <div className="stack" style={{ gap: 4 }}>
                          <LimitBar
                            value={l.usedMib}
                            limit={l.approvedMib}
                            direction="max"
                            compact
                            label=""
                            tone={
                              l.condition === "broken"
                                ? "bad"
                                : l.condition === "degraded"
                                  ? "warn"
                                  : "ok"
                            }
                          />
                          <span className="small">
                            {Math.round(l.usedMib * 100) / 100} of{" "}
                            {l.approvedMib} MiB · {l.percent}%
                          </span>
                        </div>
                      ) : (
                        <span className="muted small">
                          {l ? "not known now (result older than 15 min)" : "—"}
                        </span>
                      )}
                    </td>
                    <td>
                      {l ? (
                        <StateBadge value={l.condition} />
                      ) : (
                        <button
                          type="button"
                          className="linkbtn small tone-warn"
                          onClick={() => setEditing({ customerId: r.id })}
                        >
                          Add the contracted allowance →
                        </button>
                      )}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {l && (
                        <span
                          className="row"
                          style={{
                            gap: 6,
                            justifyContent: "flex-end",
                            flexWrap: "nowrap",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setEditing({
                                customerId: r.id,
                                index: l.index,
                                used: l.usedMib,
                              })
                            }
                          >
                            Edit limit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setScope(r.id)}
                          >
                            30 days →
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
      {editing && (
        <AllowanceEditor
          customerId={editing.customerId}
          index={editing.index}
          usedTodayMib={editing.used}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
    </>
  );
}

export function TelemetryLicence() {
  const { scope } = useScope();
  const portfolio = usePortfolio();
  const [editing, setEditing] = useState<Editing | null>(null);
  const customerId = scope ?? "";
  const lic = useLoad(
    () =>
      customerId
        ? api.get<Licence>(`/telemetry/licence?customerId=${customerId}`)
        : Promise.resolve(null),
    [customerId],
  );
  return (
    <>
      <Topbar
        crumbs={["Telemetry", "Ingestion & licence"]}
        tabs={TELEMETRY_TABS}
      />
      <PageHead
        title="Ingestion & licence"
        sub="Is each customer inside their approved daily volume — and is the number trustworthy?"
      />
      {!scope && <LicenceSummary />}
      <ErrorNote error={lic.error} />
      {scope && lic.loading && <Loading />}
      {lic.data && lic.data.allowances.length === 0 && (
        <Empty
          icon={<Radio size={22} />}
          title="No daily allowance approved for this customer"
        >
          Enter the contracted daily allowance, with where the number comes
          from. OpsX then measures usage from the customer's own Splunk.
          <div style={{ marginTop: 12 }}>
            <button
              className="btn btn-primary"
              onClick={() => setEditing({ customerId })}
            >
              Add allowance
            </button>
          </div>
        </Empty>
      )}
      {lic.data?.allowances.map((a) => (
        <AllowanceView
          key={a.itemId}
          a={a}
          customerName={lic.data!.customer.name}
          onEdit={(used) => setEditing({ customerId, index: a.index, used })}
        />
      ))}
      <p className="muted small">
        Source: Splunk license_usage.log on the customer's Splunk, index →
        customer from discovery. Days follow the customer's time zone.
      </p>
      {editing && (
        <AllowanceEditor
          customerId={editing.customerId}
          index={editing.index}
          usedTodayMib={editing.used}
          onClose={() => setEditing(null)}
          onSaved={() => {
            lic.reload();
            portfolio.reload();
          }}
        />
      )}
    </>
  );
}

// --- SIEM health: "Can our SIEMs receive, index and search — apart from any one customer?" -------

interface Siem {
  id: string;
  name: string;
  host: string;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  last_test_at: string | null;
  health: {
    condition: string;
    explanation: string;
    notGreen?: Array<{ name: string; health: string; reasons: string[] }>;
  } | null;
  health_at: string | null;
  resources: {
    hosts: Array<{
      host: string;
      cpuPercent: number | null;
      memUsedMb: number | null;
      memTotalMb: number | null;
      partitions: Array<{
        mount: string;
        availableMb: number | null;
        capacityMb: number | null;
      }>;
    }>;
    error?: string;
    queueFillPercent?: number | null;
    forwarders?: Array<{ name: string; last: string }>;
    pipelineError?: string;
  } | null;
  problems: Array<{
    id: string;
    opened_at: string;
    closed_at: string | null;
    condition: string;
    evidence: string;
    explanation: string;
  }> | null;
}

const fresh = (iso: string | null, min = 15) =>
  !!iso && Date.now() - new Date(iso).getTime() < min * 60_000;

function Meter2({
  label,
  value,
  text,
  warnAt = 80,
  badAt = 90,
}: {
  label: string;
  value: number | null;
  text: string;
  warnAt?: number;
  badAt?: number;
}) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="row small" style={{ justifyContent: "space-between" }}>
        <span className="muted">{label}</span>
        <span>{text}</span>
      </span>
      {value !== null && (
        <Progress
          percent={value}
          tone={value >= badAt ? "bad" : value >= warnAt ? "warn" : "ok"}
        />
      )}
    </div>
  );
}

// --- SIEM health · Scheduled searches (R2): "Did the approved searches run as approved?" -----------------
// Execution only: on time, not skipped, without errors. It never says whether the detection logic is right.

interface SearchItem {
  id: string;
  customer_id: string;
  customer_name: string;
  subject: string;
  value: number;
  status: string;
  note: string | null;
  condition: string | null;
  evidence: string | null;
  explanation: string | null;
  detail: Record<string, unknown> | null;
  evaluated_at: string | null;
  stale: boolean | null;
  issue_id: string | null;
}
interface Known {
  connection_id: string;
  connection_name: string;
  customer_id: string | null;
  subject: string;
  value: {
    cron: string | null;
    intervalMinutes: number | null;
    disabled: boolean;
    ok25h: boolean | null;
    errored25h: number | null;
    lastError: string | null;
  };
}
interface SchedServer {
  id: string;
  name: string;
  customer_id: string | null;
  customer_name: string | null;
  scheduler: {
    condition: string;
    explanation: string;
    runs?: number;
    skipped?: number;
  } | null;
  observed_at: string | null;
}
const searchName = (subject: string) => subject.slice(subject.indexOf("/") + 1);
const searchApp = (subject: string) => subject.slice(0, subject.indexOf("/"));
// Why a readable scheduled search is not watched — said plainly, never left out.
function notWatchedWhy(k: Known): string {
  if (!k.customer_id) return "shared Splunk · ownership not assigned";
  if (k.value.disabled) return "disabled";
  if (k.value.intervalMinutes === null)
    return "runs weekly or less often, or schedule not understood";
  if (k.value.intervalMinutes > 1440) return "runs less than daily";
  if (k.value.ok25h === false)
    return k.value.errored25h
      ? "every run failed in 25 h"
      : "no successful run in 25 h";
  return "not approved";
}

function ScheduledSearches() {
  const inScope = useInScope();
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const d = useLoad(() =>
    api.get<{ servers: SchedServer[]; items: SearchItem[]; known: Known[] }>(
      "/telemetry/scheduled-searches",
    ),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (!d.data) return <ErrorNote error={d.error} />;
  const items = d.data.items.filter((i) => inScope(i.customer_id));
  const approved = items.filter((i) => i.status === "approved");
  const waiting = items.filter((i) => i.status === "proposed");
  const servers = d.data.servers.filter((x) => inScope(x.customer_id, true));
  const st = (i: SearchItem) =>
    !i.condition || i.stale ? "unknown" : i.condition;
  const bad = approved.filter((i) => ["broken", "degraded"].includes(st(i)));
  const watchedSubjects = new Set(
    items.map((i) => `${i.customer_id}|${i.subject}`),
  );
  const unwatched = d.data.known.filter(
    (k) =>
      inScope(k.customer_id, true) &&
      !watchedSubjects.has(`${k.customer_id}|${k.subject}`),
  );
  const approveSome = async (ids: string[]) => {
    setBusy(true);
    setErr(null);
    try {
      for (const id of ids) await api.post(`/baseline/${id}/approve`, {});
      d.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const sorted = [...approved].sort(
    (a, b) =>
      ORDER.indexOf(st(a)) - ORDER.indexOf(st(b)) ||
      a.subject.localeCompare(b.subject),
  );
  return (
    <Section
      title={
        bad.length
          ? `${bad.length} approved search${bad.length > 1 ? "es" : ""} not running as approved`
          : approved.length
            ? `All ${approved.length} approved searches ran as approved`
            : "No scheduled search approved yet"
      }
      sub="Execution only: on time, not skipped, without errors — it does not prove the detection works."
    >
      {servers.length > 0 && (
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Search scheduler</th>
                <th>State</th>
                <th>Last 15 min</th>
              </tr>
            </thead>
            <tbody>
              {servers.map((x) => (
                <tr key={x.id}>
                  <td>
                    {x.name}
                    <div className="muted small">
                      {x.customer_name ?? "shared"}
                    </div>
                  </td>
                  <td>
                    <StateBadge
                      value={
                        x.scheduler && fresh(x.observed_at)
                          ? x.scheduler.condition
                          : "unknown"
                      }
                    />
                  </td>
                  <td className="small">
                    {x.scheduler
                      ? firstSentence(x.scheduler.explanation)
                      : "Not read yet."}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {waiting.length > 0 && (
        <div className="alert alert-warn small stack" style={{ gap: 6 }}>
          <span
            className="row"
            style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}
          >
            <strong>
              {waiting.length} scheduled search{waiting.length > 1 ? "es" : ""}{" "}
              waiting for approval
            </strong>
            <span className="muted">
              · enabled, at least daily, ran successfully in the last 25 h
            </span>
            {lead ? (
              <button
                className="btn btn-sm btn-primary"
                style={{ marginLeft: "auto" }}
                disabled={busy}
                onClick={() => approveSome(waiting.map((w) => w.id))}
              >
                {busy ? "Approving…" : `Approve these ${waiting.length}`}
              </button>
            ) : (
              <span className="muted" style={{ marginLeft: "auto" }}>
                A SOC lead or admin approves them
              </span>
            )}
          </span>
          <details>
            <summary>Review</summary>
            {waiting.map((w) => (
              <div key={w.id}>
                <span className="mono">{searchName(w.subject)}</span>{" "}
                <span className="muted">
                  · {searchApp(w.subject)} · {w.customer_name} · every{" "}
                  {duration(w.value)}
                </span>
              </div>
            ))}
          </details>
          <ErrorNote error={err} />
        </div>
      )}
      {sorted.length > 0 && (
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Search</th>
                <th>Condition</th>
                <th>Measured</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sorted.map((i) => {
                const rd = readResult({
                  kind: "scheduled_search",
                  condition: st(i),
                  evidence: i.evidence,
                  detail: i.detail,
                  value: i.value,
                  explanation: i.explanation,
                });
                return (
                  <tr key={i.id}>
                    <td>
                      <span className="mono">{searchName(i.subject)}</span>
                      <div className="muted small">
                        {searchApp(i.subject)} · {i.customer_name} · every{" "}
                        {duration(i.value)}
                      </div>
                    </td>
                    <td>
                      <StateBadge value={st(i)} />
                    </td>
                    <td style={{ minWidth: 240 }}>
                      <div style={{ fontWeight: 500 }}>
                        {i.condition ? rd.verdict : "Not checked yet"}
                      </div>
                      {rd.limit && (
                        <LimitBar
                          {...rd.limit}
                          compact
                          tone={
                            st(i) === "healthy"
                              ? "ok"
                              : st(i) === "unknown"
                                ? "muted"
                                : undefined
                          }
                        />
                      )}
                      <div className="muted small">
                        {[
                          rd.facts[2] &&
                            `${rd.facts[2].value} recent runs · ${rd.facts[2].note}`,
                          i.evaluated_at && `checked ${ago(i.evaluated_at)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {st(i) !== "healthy" && i.issue_id && (
                        <Link className="why-link" to={`/issues/${i.issue_id}`}>
                          Why? →
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unwatched.length > 0 && (
        <details>
          <summary className="small">
            {unwatched.length} more scheduled search
            {unwatched.length > 1 ? "es" : ""} OpsX can read, not watched — with
            the reason
          </summary>
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Search</th>
                  <th>Splunk</th>
                  <th>Schedule</th>
                  <th>Not watched because</th>
                </tr>
              </thead>
              <tbody>
                {unwatched.slice(0, 300).map((k) => (
                  <tr key={`${k.connection_id}|${k.subject}`}>
                    <td>
                      <span className="mono">{searchName(k.subject)}</span>
                      <div className="muted small">{searchApp(k.subject)}</div>
                    </td>
                    <td className="small">{k.connection_name}</td>
                    <td className="small">
                      {k.value.intervalMinutes
                        ? `every ${duration(k.value.intervalMinutes)}`
                        : (k.value.cron ?? "—")}
                    </td>
                    <td
                      className="small"
                      title={k.value.lastError ?? undefined}
                    >
                      {notWatchedWhy(k)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </Section>
  );
}

export function TelemetrySiem() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Siem[]>("/infrastructure"));
  const error = all.error;
  const data = all.data?.filter((s) => inScope(s.customer_id));
  const cond = (s: Siem) =>
    fresh(s.health_at) ? (s.health?.condition ?? "unknown") : "unknown";
  const reachable = (s: Siem) =>
    fresh(s.health_at) && s.health?.condition !== "unknown";
  const fwd = (s: Siem) => {
    const all = s.resources?.forwarders ?? [];
    return { all, up: all.filter((f) => fresh(f.last)) };
  };
  const totals = (data ?? []).reduce(
    (t, s) => ({ up: t.up + fwd(s).up.length, all: t.all + fwd(s).all.length }),
    { up: 0, all: 0 },
  );
  // Only a problem on the data path (receive, parse, queue, index, disk) can stop data arriving.
  const onPathBad = (data ?? []).filter(
    (x) =>
      ["broken", "degraded"].includes(cond(x)) &&
      siemVerdict(cond(x), x.health?.notGreen).startsWith("On the data path"),
  );
  const problems = (data ?? [])
    .flatMap((s) => (s.problems ?? []).map((p) => ({ ...p, siem: s })))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
  return (
    <>
      <Topbar crumbs={["Telemetry", "SIEM health"]} tabs={TELEMETRY_TABS} />
      <PageHead
        title="SIEM health"
        sub="Are our SIEMs able to receive, index and search — separately from any one customer?"
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <section className="card stack verdict">
            <div className="meta">
              <StateBadge
                value={
                  !data.length
                    ? "unknown"
                    : data.some((x) => cond(x) === "unknown")
                      ? "unknown"
                      : onPathBad.length
                        ? "broken"
                        : "healthy"
                }
              />
              <span>{data.length} Splunk servers OpsX reads</span>
            </div>
            <h1>
              {!data.length
                ? "No Splunk connected yet"
                : onPathBad.length
                  ? `${onPathBad.length} Splunk${onPathBad.length > 1 ? "s" : ""} with a problem on the data path`
                  : data.some((x) => !reachable(x))
                    ? `${data.filter((x) => !reachable(x)).length} Splunk${data.filter((x) => !reachable(x)).length > 1 ? "s" : ""} cannot be read`
                    : "Every Splunk can receive, index and search"}
            </h1>
            <FactStrip
              facts={[
                {
                  label: "Readable by OpsX",
                  value: `${data.filter(reachable).length} of ${data.length}`,
                  note: "read in the last 15 min",
                },
                {
                  label: "Problem on the data path",
                  value: String(onPathBad.length),
                  note: "can stop data arriving",
                },
                {
                  label: "Other warnings",
                  value: String(
                    data.filter(
                      (x) =>
                        ["broken", "degraded"].includes(cond(x)) &&
                        !onPathBad.includes(x),
                    ).length,
                  ),
                  note: "e.g. IOWait · cannot stop data",
                },
                {
                  label: "Forwarders connected",
                  value: totals.all ? `${totals.up} of ${totals.all}` : "—",
                  note: totals.all
                    ? "seen in the last 15 min"
                    : "none seen · data may arrive by HEC",
                },
              ]}
            />
          </section>
          <div
            className="grid2"
            style={{
              gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            }}
          >
            {data.map((s) => {
              const h = s.resources?.hosts[0];
              const mem =
                h?.memUsedMb != null && h.memTotalMb
                  ? (h.memUsedMb / h.memTotalMb) * 100
                  : null;
              const disk =
                h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
              const diskUsed =
                disk?.capacityMb && disk.availableMb !== null
                  ? ((disk.capacityMb - disk.availableMb) / disk.capacityMb) *
                    100
                  : null;
              const f = fwd(s);
              const down = f.all.filter((x) => !fresh(x.last));
              return (
                <section key={s.id} className="card stack">
                  <div className="section-head">
                    <div>
                      <h2>{s.name} (Splunk)</h2>
                      <p className="muted small">
                        {s.customer_name ?? "shared"} · {s.host}
                      </p>
                    </div>
                    <StateBadge value={cond(s)} />
                  </div>
                  <p style={{ fontWeight: 500 }}>
                    {siemVerdict(cond(s), s.health?.notGreen)}
                  </p>
                  <Meter2
                    label={`Disk ${disk?.mount ?? ""}`}
                    value={diskUsed}
                    text={
                      disk?.availableMb != null
                        ? `${Math.round(diskUsed ?? 0)}% used · ${(disk.availableMb / 1024).toFixed(1)} GB free`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Indexing queue"
                    value={s.resources?.queueFillPercent ?? null}
                    text={
                      s.resources?.queueFillPercent != null
                        ? `${s.resources.queueFillPercent}% full`
                        : s.resources?.pipelineError
                          ? "not readable"
                          : "not reported"
                    }
                    warnAt={60}
                    badAt={90}
                  />
                  <Meter2
                    label="CPU"
                    value={h?.cpuPercent ?? null}
                    text={
                      h?.cpuPercent != null
                        ? `${h.cpuPercent}%`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Memory"
                    value={mem}
                    text={mem !== null ? `${Math.round(mem)}%` : "not reported"}
                  />
                  <div className="kvrows">
                    <span>Forwarders</span>
                    <span>
                      {f.all.length
                        ? `${f.up.length} / ${f.all.length}${down.length ? ` · ${down.map((d) => d.name).join(", ")} down` : ""}`
                        : "none seen · HEC or local input"}
                    </span>
                    <span>OpsX link</span>
                    <span className={reachable(s) ? "" : "tone-warn"}>
                      {reachable(s)
                        ? `REST ok · ${ago(s.health_at)}`
                        : s.health_at
                          ? `last read ${ago(s.health_at)}`
                          : "not read yet"}
                    </span>
                  </div>
                  <Link
                    className="why-link"
                    to={`/infrastructure/${s.id}`}
                    style={{ width: "fit-content" }}
                  >
                    Why? CPU · RAM · disk →
                  </Link>
                </section>
              );
            })}
          </div>
          <ScheduledSearches />
          <Section
            title="SIEM problems · last 24 h"
            sub="Shared SIEM problems stay at SIEM level. If OpsX cannot reach a SIEM, its customers show Unknown — not Broken."
          >
            {problems.length === 0 ? (
              <p className="muted small">None in the last 24 h.</p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Problem</th>
                      <th>Splunk</th>
                      <th>Started</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {problems.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link to={`/issues/${p.id}`}>
                            {firstSentence(p.explanation)}
                          </Link>
                        </td>
                        <td>{p.siem.name}</td>
                        <td className="mono">
                          {new Date(p.opened_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>
                          <StateBadge
                            value={
                              p.closed_at
                                ? "healthy"
                                : p.evidence === "integration_failed"
                                  ? "unknown"
                                  : p.condition
                            }
                            label={
                              p.closed_at
                                ? "Recovered"
                                : p.evidence === "integration_failed"
                                  ? "Integration failed"
                                  : undefined
                            }
                          />
                        </td>
                        <td className="small muted">
                          {p.siem.customer_name
                            ? `customer impact: ${p.siem.customer_name}`
                            : "shared — customers show Unknown, not Broken"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
