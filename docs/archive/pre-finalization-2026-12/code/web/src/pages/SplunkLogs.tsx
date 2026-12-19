import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, X } from "lucide-react";
import { api } from "../api";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import {
  Bars,
  dayLabel,
  Progress,
  Section,
  Segmented,
  timeLabel,
  Topbar,
  Verdict,
} from "../kit";
import { useInScope } from "../scope";
import { INFRA_TABS } from "./Infrastructure";
import { ago } from "./Baseline";
import { Explain } from "../app/explain";

// Infrastructure · Splunk logs. Primary question: "What went wrong inside this Splunk, without the noise?"
// Source: splunkd.log as Splunk indexes it into _internal (sourcetype=splunkd), read-only — no shell access.
// Owner APIs: GET /api/logs/splunkd/:connectionId?range= and /api/logs/splunkd/:connectionId/lines

type Klass = "new" | "rising" | "steady" | "occasional" | "noise";
interface Pattern {
  id: string;
  level: string;
  component: string;
  pattern: string;
  example: string;
  count: number;
  last24h: number;
  days: number;
  first: string | null;
  last: string | null;
  hosts: string[];
  class: Klass;
  worth: boolean;
  noise: string | null;
  area: string;
  harm: string;
}
interface Summary {
  connection: { id: string; name: string };
  range: string;
  span: string;
  readAt: string;
  source: string;
  error: string | null;
  totals?: {
    errors: number;
    warnings: number;
    patterns: number;
    worth: number;
    fresh: number;
    hidden: number;
  };
  capped?: boolean;
  chart?: Array<Record<string, number | string>> | null;
  patterns?: Pattern[];
}
interface Line {
  time: string | null;
  host: string;
  level: string;
  component: string;
  message: string;
  raw: string;
}
interface Lines {
  error: string | null;
  lines: Line[];
  more: boolean;
}
interface Filter {
  title: string;
  level: string;
  component?: string;
  pattern?: string;
}

const PRESETS = [
  { key: "4h", label: "4 h" },
  { key: "1d", label: "1 d" },
  { key: "3d", label: "3 d" },
  { key: "7d", label: "7 d" },
  { key: "14d", label: "14 d" },
  { key: "30d", label: "30 d" },
];
const CLASS: Record<Klass, { label: string; tone: string }> = {
  new: { label: "New in 24 h", tone: "bad" },
  rising: { label: "Rising", tone: "warn" },
  occasional: { label: "Now and then", tone: "muted" },
  steady: { label: "Every day", tone: "muted" },
  noise: { label: "Known noise", tone: "muted" },
};
const TOP = 10;
const levelTone = (l: string) => (l === "WARN" ? "warn" : "bad");
const TEXT_OK = /^[A-Za-z0-9 .:/=-]{0,60}$/;
const rangeLabel = (r: string) =>
  r === "4h"
    ? "last 4 hours"
    : `last ${r.replace("d", "")} day${r === "1d" ? "" : "s"}`;
const at = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";

export function SplunkLogs() {
  const inScope = useInScope();
  const [params, setParams] = useSearchParams();
  const servers = useLoad(() =>
    api.get<
      Array<{
        id: string;
        name: string;
        customer_id: string | null;
        customer_name: string | null;
      }>
    >("/infrastructure"),
  );
  const list = (servers.data ?? []).filter((s) => inScope(s.customer_id));
  const server =
    list.find((s) => s.id === params.get("server"))?.id ?? list[0]?.id ?? "";
  const range = /^(4h|([1-9]|[12][0-9]|30)d)$/.test(params.get("range") ?? "")
    ? params.get("range")!
    : "1d";
  const [days, setDays] = useState(
    range.endsWith("d") ? range.replace("d", "") : "",
  );
  useEffect(
    () => setDays(range.endsWith("d") ? range.replace("d", "") : ""),
    [range],
  );
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next, { replace: true });
  };
  const sum = useLoad(
    () =>
      server
        ? api.get<Summary>(`/logs/splunkd/${server}?range=${range}`)
        : Promise.resolve(null),
    [server, range],
  );
  const [lines, setLines] = useState<Filter | null>(null);
  const d = sum.data;
  const [area, setArea] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setArea(null);
    setShowAll(false);
  }, [server, range]);
  const worthAll = d?.patterns?.filter((p) => p.worth) ?? [];
  const worth = worthAll.filter((p) => !area || p.area === area);
  const shownWorth = showAll ? worth : worth.slice(0, TOP);
  // Summary: which parts of Splunk the errors worth a look come from.
  const areas = [...new Set(worthAll.map((p) => p.area))]
    .map((a) => {
      const ps = worthAll.filter((p) => p.area === a);
      return {
        area: a,
        patterns: ps.length,
        lines: ps.reduce((n, p) => n + p.count, 0),
        errors: ps.some((p) => p.level !== "WARN"),
      };
    })
    .sort((a, b) => b.lines - a.lines);
  const topLines = areas[0]?.lines ?? 1;
  const steady =
    d?.patterns?.filter((p) => !p.worth && p.class !== "noise") ?? [];
  const noise = d?.patterns?.filter((p) => p.class === "noise") ?? [];
  const short = range === "4h" || range === "1d" || range === "3d";
  const points = (d?.chart ?? []).map((c) => {
    const v = Number(c.FATAL ?? 0) + Number(c.CRIT ?? 0) + Number(c.ERROR ?? 0);
    const iso = String(c.start);
    return {
      label: short ? `${dayLabel(iso)} ${timeLabel(iso)}` : dayLabel(iso),
      value: v,
      tone: v ? ("bad" as const) : ("ok" as const),
    };
  });

  return (
    <>
      <Topbar crumbs={["Splunk Operations", "Splunk Diagnostics"]} tabs={INFRA_TABS} />
      <PageHead
        title="Splunk logs"
        sub="What went wrong inside Splunk (splunkd.log) — grouped into patterns, noise folded away"
        actions={
          d && !d.error ? (
            <button
              className="btn btn-primary"
              onClick={() =>
                setLines({
                  title: `All errors · ${rangeLabel(range)}`,
                  level: "errors",
                })
              }
            >
              All errors
            </button>
          ) : undefined
        }
      />
      <ErrorNote error={servers.error} />
      {servers.data && list.length === 0 && (
        <p className="muted small">
          No Splunk connection for this customer yet.
        </p>
      )}
      {list.length > 0 && (
        <div className="toolbar">
          <select
            aria-label="Splunk server"
            value={server}
            onChange={(e) => set("server", e.target.value)}
          >
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.customer_name ?? "shared"}
              </option>
            ))}
          </select>
          <Segmented
            label="Time range"
            value={PRESETS.some((p) => p.key === range) ? range : ""}
            onChange={(v) => set("range", v)}
            options={PRESETS}
          />
          <label className="row small" style={{ gap: 6 }}>
            Last
            <input
              type="number"
              min={1}
              max={30}
              value={days}
              aria-label="Number of days"
              style={{ width: 64 }}
              onChange={(e) => setDays(e.target.value)}
              onBlur={() => {
                const n = Math.round(Number(days));
                if (n >= 1 && n <= 30) set("range", `${n}d`);
              }}
              onKeyDown={(e) =>
                e.key === "Enter" && (e.target as HTMLInputElement).blur()
              }
            />
            days
          </label>
          {d && (
            <span className="muted small" style={{ marginLeft: "auto" }}>
              read {ago(d.readAt)} · kept 3 min
            </span>
          )}
        </div>
      )}
      <ErrorNote error={sum.error} />
      {server && sum.loading && <Loading />}
      {d?.error && (
        <div className="alert alert-bad small">
          <strong>Could not read splunkd.log from {d.connection.name}.</strong>{" "}
          {d.error}. The OpsX role needs read access to the{" "}
          <code>_internal</code> index (see the Splunk integration guide). This
          says nothing about whether Splunk itself is healthy.
        </div>
      )}
      {d?.totals && (
        <>
          <Verdict
            state={
              d.totals.fresh
                ? "broken"
                : d.totals.worth
                  ? "degraded"
                  : "healthy"
            }
            meta={[d.connection.name, rangeLabel(range)]}
            title={
              d.totals.fresh
                ? `${d.totals.fresh} new or rising error pattern${d.totals.fresh > 1 ? "s" : ""}`
                : d.totals.worth
                  ? `${d.totals.worth} pattern${d.totals.worth > 1 ? "s" : ""} worth a look, none new`
                  : "Nothing worth a look"
            }
            facts={[
              {
                label: "Error lines",
                value: d.totals.errors.toLocaleString("en-US"),
                note: "FATAL, CRIT and ERROR",
              },
              {
                label: "Worth a look",
                value: String(d.totals.worth),
                note: `of ${d.totals.patterns} patterns${d.capped ? " (top 300)" : ""}`,
              },
              {
                label: "New or rising",
                value: String(d.totals.fresh),
                note:
                  short && range !== "3d"
                    ? "needs a range over 1 day"
                    : "started or jumped in 24 h",
              },
              {
                label: "Folded away",
                value: d.totals.hidden.toLocaleString("en-US"),
                note: "known noise and steady warnings",
              },
            ]}
          />
          {d.chart && (
            <Section
              title={`Errors per ${d.span === "1d" ? "day" : d.span === "1h" ? "hour" : "10 min"}`}
              sub={`FATAL + CRIT + ERROR lines in splunkd.log · ${rangeLabel(range)} · zero means Splunk logged none`}
            >
              <Bars
                points={points}
                unit="lines"
                height={130}
                axis={[
                  points[0]?.label ?? "",
                  points[Math.floor(points.length / 2)]?.label ?? "",
                  "now",
                ]}
                ariaLabel="Errors per period"
              />
            </Section>
          )}
          {areas.length > 0 && (
            <Section
              title="Where the problems come from"
              sub="Patterns worth a look, by part of Splunk · click one to show only it"
            >
              <div className="areabars">
                {areas.map((a) => (
                  <button
                    key={a.area}
                    type="button"
                    className={`areabar${area === a.area ? " on" : ""}`}
                    onClick={() => setArea(area === a.area ? null : a.area)}
                    aria-pressed={area === a.area}
                  >
                    <span className="small" style={{ fontWeight: 500 }}>
                      {a.area}
                    </span>
                    <Progress
                      percent={(a.lines / topLines) * 100}
                      tone={a.errors ? "bad" : "warn"}
                    />
                    <span className="mono small">
                      {a.lines.toLocaleString("en-US")} lines · {a.patterns}{" "}
                      pattern{a.patterns === 1 ? "" : "s"}
                    </span>
                  </button>
                ))}
              </div>
            </Section>
          )}
          <Section
            title={area ? `Worth a look · ${area}` : "Worth a look"}
            sub="Errors first, then what is new or rising. Same message with different numbers, addresses or ids = one pattern."
            actions={
              area ? (
                <button className="btn btn-sm" onClick={() => setArea(null)}>
                  All areas
                </button>
              ) : undefined
            }
          >
            {worth.length === 0 && (
              <p className="muted small"><Explain>{"Nothing worth a look: no errors, and every warning is either seen every day or known noise."}</Explain></p>
            )}
            {shownWorth.map((p) => (
              <PatternRow
                key={p.id}
                p={p}
                onView={() =>
                  setLines({
                    title: p.pattern,
                    level: p.level,
                    component: p.component,
                    pattern: p.id,
                  })
                }
              />
            ))}
            {worth.length > TOP && (
              <button className="btn" onClick={() => setShowAll(!showAll)}>
                {showAll
                  ? `Show top ${TOP}`
                  : `Show all ${worth.length} patterns`}
              </button>
            )}
          </Section>
          {(steady.length > 0 || noise.length > 0) && (
            <Section
              title="Folded away"
              sub="Still counted, never deleted — open to check"
            >
              {steady.length > 0 && (
                <details>
                  <summary className="small">
                    Other warnings — not new or rising ({steady.length}{" "}
                    patterns,{" "}
                    {steady
                      .reduce((n, p) => n + p.count, 0)
                      .toLocaleString("en-US")}{" "}
                    lines)
                  </summary>
                  <div className="stack" style={{ marginTop: 10 }}>
                    {steady.map((p) => (
                      <PatternRow
                        key={p.id}
                        p={p}
                        onView={() =>
                          setLines({
                            title: p.pattern,
                            level: p.level,
                            component: p.component,
                            pattern: p.id,
                          })
                        }
                      />
                    ))}
                  </div>
                </details>
              )}
              {noise.length > 0 && (
                <details>
                  <summary className="small">
                    Known noise ({noise.length} patterns,{" "}
                    {noise
                      .reduce((n, p) => n + p.count, 0)
                      .toLocaleString("en-US")}{" "}
                    lines)
                  </summary>
                  <div className="stack" style={{ marginTop: 10 }}>
                    {noise.map((p) => (
                      <PatternRow
                        key={p.id}
                        p={p}
                        onView={() =>
                          setLines({
                            title: p.pattern,
                            level: p.level,
                            component: p.component,
                            pattern: p.id,
                          })
                        }
                      />
                    ))}
                  </div>
                </details>
              )}
            </Section>
          )}
          <p className="muted small">
            {d.source}. Splunk keeps _internal for 30 days by default, so older
            lines may be gone. Read-only search with OpsX's token; nothing is
            run on the server.
          </p>
        </>
      )}
      {lines && server && (
        <LinesPanel
          server={server}
          serverName={d?.connection.name ?? ""}
          range={range}
          filter={lines}
          onClose={() => setLines(null)}
        />
      )}
    </>
  );
}

function PatternRow({ p, onView }: { p: Pattern; onView: () => void }) {
  const c = CLASS[p.class];
  return (
    <div className="logrow">
      <div
        className="row"
        style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
      >
        <span className={`pill tone-${levelTone(p.level)}`}>{p.level}</span>
        <span className={`chip tone-${c.tone}`}>{c.label}</span>
        <strong className="small">{p.component}</strong>
        <span className="muted small">· {p.area}</span>
        <span className="mono" style={{ marginLeft: "auto" }}>
          {p.count.toLocaleString("en-US")}×
        </span>
      </div>
      <div className="mono logmsg">{p.pattern}</div>
      <span className="small">
        {p.noise ? (
          <span className="muted">Why it is folded: {p.noise}</span>
        ) : (
          <>
            <span className="muted">What it can harm:</span> {p.harm}
          </>
        )}
      </span>
      <div
        className="row small muted"
        style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}
      >
        <span>last 24 h: {p.last24h.toLocaleString("en-US")}</span>
        <span>
          on {p.days} day{p.days === 1 ? "" : "s"}
        </span>
        <span>first {at(p.first)}</span>
        <span>last {at(p.last)}</span>
        <span>{p.hosts.join(", ")}</span>
        <button
          className="btn btn-sm"
          style={{ marginLeft: "auto" }}
          onClick={onView}
        >
          View lines →
        </button>
      </div>
    </div>
  );
}

function LinesPanel({
  server,
  serverName,
  range,
  filter,
  onClose,
}: {
  server: string;
  serverName: string;
  range: string;
  filter: Filter;
  onClose: () => void;
}) {
  const [level, setLevel] = useState(filter.level);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<Line[][]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const base = new URLSearchParams({
    range,
    level: level === "all" ? "" : level,
    ...(filter.component ? { component: filter.component } : {}),
    ...(filter.pattern ? { pattern: filter.pattern } : {}),
    ...(q ? { q } : {}),
  });
  const key = base.toString();
  const load = async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const p = new URLSearchParams(base);
      p.set("offset", String(offset));
      for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
      const r = await api.get<Lines>(`/logs/splunkd/${server}/lines?${p}`);
      setReadError(r.error);
      setPages((old) => (offset ? [...old, r.lines] : [r.lines]));
      setMore(r.more);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    setOpen(null);
    load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, server]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const rows = pages.flat();
  const textOk = TEXT_OK.test(text);
  return (
    <div
      className="drawer-back"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="splunkd.log lines"
      >
        <div className="section-head" style={{ flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>Real lines from splunkd.log</h2>
            <p className="muted small mono logmsg" style={{ marginTop: 4 }}>
              {filter.title}
            </p>
            <p className="muted small">
              {serverName} · {rangeLabel(range)} · newest first · click a line
              for the full text
            </p>
          </div>
          <button
            className="btn btn-sm"
            aria-label="Close"
            onClick={onClose}
            style={{ flex: "none" }}
          >
            <X size={15} />
          </button>
        </div>
        <div className="toolbar">
          {!filter.pattern && (
            <select
              aria-label="Level"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
            >
              <option value="errors">Errors (FATAL, CRIT, ERROR)</option>
              <option value="WARN">Warnings</option>
              <option value="all">Errors and warnings</option>
            </select>
          )}
          <form
            className="row"
            style={{ gap: 6, flex: "1 1 220px" }}
            onSubmit={(e) => {
              e.preventDefault();
              if (textOk) setQ(text.trim());
            }}
          >
            <input
              type="search"
              placeholder="Contains text, e.g. refused"
              aria-label="Filter lines by text"
              value={text}
              maxLength={60}
              onChange={(e) => setText(e.target.value)}
              style={{ flex: 1 }}
            />
            <button className="btn btn-sm" disabled={!textOk}>
              Filter
            </button>
          </form>
        </div>
        {!textOk && (
          <span className="small tone-warn">
            Letters, digits, space and . : / = - only.
          </span>
        )}
        <ErrorNote error={error} />
        {readError && (
          <div className="alert alert-bad small">
            Could not read the lines: {readError}
          </div>
        )}
        <div className="loglines">
          {rows.map((l, i) => (
            <div key={i} className={`logline${open === i ? " on" : ""}`}>
              <button
                type="button"
                onClick={() => setOpen(open === i ? null : i)}
              >
                <span className="mono t">{at(l.time)}</span>
                <span className={`pill tone-${levelTone(l.level)}`}>
                  {l.level}
                </span>
                <span className="small c">{l.component}</span>
                <span className="small m">{l.message}</span>
              </button>
              {open === i && (
                <div className="raw">
                  <div
                    className="row small muted"
                    style={{ justifyContent: "space-between" }}
                  >
                    <span>
                      host {l.host} · {l.time ?? ""}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        navigator.clipboard
                          ?.writeText(l.raw)
                          .catch(() => undefined)
                      }
                    >
                      <Copy size={13} /> Copy
                    </button>
                  </div>
                  <pre>{l.raw}</pre>
                </div>
              )}
            </div>
          ))}
          {!busy && !readError && rows.length === 0 && (
            <p className="muted small">No lines match in this time range.</p>
          )}
        </div>
        {busy && <Loading />}
        {more && !busy && (
          <button className="btn" onClick={() => load(rows.length)}>
            Load 100 more
          </button>
        )}
      </aside>
    </div>
  );
}
