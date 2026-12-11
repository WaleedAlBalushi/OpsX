import { SeenBefore, type SeenBeforeData } from "./Known";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Bars,
  Checked,
  FactStrip,
  LimitBar,
  Section,
  StateBadge,
  Topbar,
  timeLabel,
  Segmented,
} from "../kit";
import { firstSentence, readResult } from "../facts";
import type { InvestigationData } from "./Investigation";
import { WhyDetails } from "./Why";

// Issues · Why?  Primary question: "Why is this not Healthy, what did OpsX already check, and what next?"
// Owner APIs: GET /api/issues/:id, GET /api/issues/:id/volume. Same page for every kind of finding.

export type IssueData = Data;
interface Data {
  issue: {
    id: string;
    title: string;
    condition: string;
    evidence: string;
    explanation: string;
    detail: Parameters<typeof WhyDetails>[0]["detail"];
    investigation: (InvestigationData & { next?: string[] }) | null;
    opened_at: string;
    last_seen_at: string;
    closed_at: string | null;
    notified_at: string | null;
    acknowledged_at: string | null;
    healthy_streak: number;
    customer_id: string | null;
    customer_name: string | null;
    customer_status: string | null;
    connection_id: string | null;
    connection_name: string | null;
    timezone: string | null;
    kind: string | null;
    subject: string | null;
    expected_value: number | null;
    late_minutes: number | null;
    unit: string | null;
  };
  label: string;
  history: Array<{
    evaluated_at: string;
    condition: string;
    silent_minutes: number | null;
    used_mib: number | null;
  }>;
  sameCause: number;
  situation: {
    id: string;
    title: string;
    condition: string;
    root_issue_id: string | null;
    summary: string | null;
    cause: string | null;
    members: number;
    closed_at: string | null;
    seen_before?: unknown;
  } | null;
  lastEvent: string | null;
  firstFailed: string | null;
  impact: Array<{ who: string; effect: string; note: string }>;
  map: CauseMapData;
  changes: Array<{
    id: string;
    title: string;
    status: string;
    requested_at: string;
  }>;
  events: Array<{
    at: string;
    actor_label: string;
    action: string;
    detail: { from?: number | null; to?: number; kind?: string } | null;
  }>;
}
type MapNode = {
  label: string;
  detail: string;
  tone: "bad" | "warn" | "ok" | "muted";
  source?: string;
};
interface CauseMapData {
  cause: MapNode[];
  server: (MapNode & { id: string }) | null;
  carries: MapNode[];
  harmed: Array<MapNode & { id: string; effect: string }>;
}

// Cause → where → what it carries → who is harmed. Left to right is the direction harm travels.
export function CauseMap({ m }: { m: CauseMapData }) {
  const col = (
    title: string,
    nodes: Array<MapNode & { effect?: string; to?: string }>,
    empty: string,
  ) => (
    <div className="cm-col">
      <span className="cm-head">{title}</span>
      {nodes.length === 0 && <span className="muted small">{empty}</span>}
      {nodes.map((n, k) => {
        const body = (
          <>
            <span className="row" style={{ gap: 6, alignItems: "center" }}>
              <span className={`dot bg-${n.tone}`} aria-hidden="true" />
              <strong className="small">{n.label}</strong>
              {n.effect && (
                <span className={`chip tone-${n.tone}`}>{n.effect}</span>
              )}
            </span>
            <span className="small muted cm-detail">{n.detail}</span>
            {n.source && <span className="mono cm-src">{n.source}</span>}
          </>
        );
        return n.to ? (
          <Link key={k} to={n.to} className="cm-node">
            {body}
          </Link>
        ) : (
          <div key={k} className="cm-node">
            {body}
          </div>
        );
      })}
    </div>
  );
  const logs = m.server
    ? `/infrastructure/logs?server=${m.server.id}&range=1d`
    : undefined;
  return (
    <Section
      title="Cause and impact"
      sub="Left to right, the way harm travels. Only links OpsX has evidence for."
    >
      <div className="causemap">
        {col(
          "Found",
          m.cause.map((n) =>
            n.label.startsWith("splunkd.log") ? { ...n, to: logs } : n,
          ),
          "No cause found on the data path",
        )}
        {col(
          "Where",
          m.server
            ? [{ ...m.server, to: `/infrastructure/${m.server.id}` }]
            : [],
          "No Splunk server linked",
        )}
        {col("Carries", m.carries, "No index seen by discovery")}
        {col(
          "Who is harmed",
          m.harmed.map((h) => ({ ...h, to: `/customers/${h.id}` })),
          "No customer uses this server",
        )}
      </div>
      <span className="muted small">
        confirmed = a failing check of that customer proves it · affected now =
        it has its own open issue · possible = only shares the server, nothing
        proves harm
      </span>
    </Section>
  );
}

interface Volume {
  points: Array<{ start: string; count: number }> | null;
  band?: { low: number; high: number };
  source?: string;
  error?: string;
}

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh",
  stale: "Stale",
  empty: "Search worked, no events",
  integration_failed: "Could not read",
  not_configured: "Not configured",
  never_observed: "Never observed",
};
const EFFECT_TONE: Record<string, string> = {
  Confirmed: "tone-bad",
  Possible: "tone-warn",
  "Visibility lost": "tone-warn",
  "Shows it": "tone-muted",
  Watch: "tone-muted",
};
const clock = (iso: string | null, tz?: string) =>
  iso
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(iso))
    : "—";

type HistoryHours = "6" | "24" | "168";
const HISTORY_WINDOWS = [
  { key: "6" as const, label: "6 h" },
  { key: "24" as const, label: "24 h" },
  { key: "168" as const, label: "7 d" },
];

export function Observed({ d }: { d: Data }) {
  const i = d.issue;
  const tz = i.timezone ?? undefined;
  const isSource = !!i.kind?.startsWith("telemetry_");
  // Time windows: check history 6 h / 24 h / 7 d, live volume 3 h / 6 h / 24 h.
  const [hh, setHh] = useState<HistoryHours>("24");
  const [vh, setVh] = useState<"3" | "6" | "24">("3");
  const other = useLoad(
    () =>
      hh === "24"
        ? Promise.resolve(null)
        : api.get<Data>(`/issues/${i.id}?hours=${hh}`),
    [i.id, hh],
  );
  const history = hh === "24" ? d.history : (other.data?.history ?? d.history);
  const at = (iso: string) =>
    hh === "168"
      ? `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${timeLabel(iso, tz)}`
      : timeLabel(iso, tz);
  const historySwitch = (
    <Segmented
      label="History shown"
      value={hh}
      onChange={setHh}
      options={HISTORY_WINDOWS}
    />
  );
  const vol = useLoad(
    () =>
      isSource
        ? api.get<Volume>(`/issues/${i.id}/volume?hours=${vh}`)
        : Promise.resolve({ points: null } as Volume),
    [i.id, vh],
  );
  if (i.kind === "ingestion_allowance" && i.expected_value) {
    const pts = history.filter((h) => h.used_mib !== null);
    return (
      <Section
        title="Expected vs observed"
        sub={`MiB used that customer day at each check · allowance ${i.expected_value} MiB/day (${tz ?? "UTC"})`}
        actions={historySwitch}
      >
        {pts.length ? (
          <Bars
            points={history.map((h) => ({
              label: at(h.evaluated_at),
              value:
                h.used_mib === null ? null : Math.round(h.used_mib * 100) / 100,
              tone:
                h.used_mib === null
                  ? undefined
                  : h.used_mib >= i.expected_value!
                    ? "bad"
                    : h.used_mib >= i.expected_value! * 0.8
                      ? "warn"
                      : "info",
            }))}
            maxBars={48}
            unit="MiB"
            height={190}
            lines={[
              { value: i.expected_value, label: "allowance", tone: "bad" },
              { value: i.expected_value * 0.8, label: "80%", tone: "warn" },
            ]}
            axis={[at(history[0].evaluated_at), "now"]}
            ariaLabel="Daily usage at each check"
          />
        ) : (
          <p className="muted small">No measured usage in this window.</p>
        )}
        <WhyDetails detail={i.detail} />
      </Section>
    );
  }
  if (isSource && vol.data?.points) {
    const band = vol.data.band!;
    return (
      <Section
        title="Expected vs observed"
        sub={`Events per 5 min · last ${vh} h · band = typical range of the 24 h before (10th–90th percentile)`}
        actions={
          <Segmented
            label="Volume shown"
            value={vh}
            onChange={setVh}
            options={[
              { key: "3", label: "3 h" },
              { key: "6", label: "6 h" },
              { key: "24", label: "24 h" },
            ]}
          />
        }
      >
        <Bars
          points={vol.data.points.map((p) => ({
            label: timeLabel(p.start, tz),
            value: p.count,
            tone: p.count === 0 || p.count < band.low ? "bad" : "info",
          }))}
          band={{
            ...band,
            label: `typical ${band.low}–${band.high} events per 5 min`,
          }}
          unit="events"
          height={190}
          axis={[`-${vh} h`, `-${Number(vh) / 2} h`, "now"]}
          ariaLabel="Events per 5 minutes against the typical range"
        />
        <span
          className="mono"
          style={{ fontSize: 11, color: "var(--muted-fg)" }}
        >
          {vol.data.source}
        </span>
      </Section>
    );
  }
  if (isSource)
    return (
      <Section
        title="Expected vs observed"
        sub={`Minutes since the newest event at each check · allowed ${i.expected_value} min`}
        actions={historySwitch}
      >
        {vol.loading ? (
          <Loading />
        ) : (
          <>
            {vol.data?.error && (
              <p className="small tone-warn">
                Live volume not available: {vol.data.error}
              </p>
            )}
            <Bars
              points={history.map((h) => ({
                label: at(h.evaluated_at),
                value: h.silent_minutes,
                tone:
                  h.silent_minutes === null
                    ? undefined
                    : h.silent_minutes > (i.expected_value ?? 0)
                      ? "bad"
                      : "ok",
              }))}
              unit="min"
              height={190}
              lines={[
                {
                  value: i.expected_value ?? 0,
                  label: "allowed silence",
                  tone: "bad",
                },
              ]}
              ariaLabel="Minutes of silence at each check"
            />
          </>
        )}
      </Section>
    );
  return (
    <Section title="Expected vs observed">
      <p className="small">{i.explanation}</p>
    </Section>
  );
}

export function IssueWhy() {
  const { id = "" } = useParams();
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const { data, error, reload } = useLoad(
    () => api.get<Data>(`/issues/${id}`),
    [id],
  );
  const [busy, setBusy] = useState(false);
  const [actError, setActError] = useState<unknown>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const i = data.issue;
  const inv = i.investigation;
  const tz = i.timezone ?? undefined;
  const state = i.closed_at ? "healthy" : i.condition;
  const stateLabel = i.closed_at
    ? "Verified recovery"
    : i.healthy_streak > 0
      ? "Recovering"
      : undefined;
  // Alarms grouped in a situation take its probable cause: it weighs every alarm on the path, this page one.
  const grouped =
    data.situation && data.situation.members > 1 ? data.situation : null;
  const reading = readResult({
    kind: i.kind,
    condition: i.closed_at ? "healthy" : i.condition,
    evidence: i.evidence,
    detail: i.detail as Record<string, unknown>,
    value: i.expected_value,
    late_minutes: i.late_minutes,
    explanation: i.explanation,
  });
  // Problems first, then what to look at, then what was ruled out.
  const ORDER = { fail: 0, warn: 1, skip: 2, ok: 3 };
  const steps = [...(inv?.steps ?? [])]
    .sort(
      (a, b) =>
        ORDER[a.offPath ? "warn" : a.state] -
        ORDER[b.offPath ? "warn" : b.state],
    )
    .map((st) => {
      const q = st.query;
      // Splunk's own log: only patterns on the data path can explain missing data; the rest is folded.
      if (st.name === "Splunk's own log" && inv?.log) {
        const top = inv.log.top;
        const on = top.filter((p) => p.onPath);
        const off = top.filter((p) => p.onPath === false);
        return {
          name: st.name,
          state: (on.length ? "warn" : "ok") as "warn" | "ok",
          short: on.length
            ? `${on.length} error pattern${on.length > 1 ? "s" : ""} on the data path near the start: ${on.map((p) => p.area).join(", ")}`
            : top.length
              ? `Nothing on the data path. ${off.length} unrelated pattern${off.length > 1 ? "s" : ""} (${[...new Set(off.map((p) => p.area))].join(", ")}).`
              : "No errors near the start.",
          more: top.length ? (
            <div className="stack" style={{ gap: 6 }}>
              {top.map((p) => (
                <div key={p.id}>
                  <strong>
                    {p.area} · {p.component} ×{p.count}
                  </strong>
                  {p.onPath === false && (
                    <span className="muted"> · not on the data path</span>
                  )}
                  <div className="mono logmsg muted">{p.pattern}</div>
                </div>
              ))}
              {inv.log.connectionId && (
                <Link
                  className="small"
                  to={`/infrastructure/logs?server=${inv.log.connectionId}&range=1d`}
                >
                  Open Splunk logs →
                </Link>
              )}
            </div>
          ) : undefined,
          query: q,
        };
      }
      const short = firstSentence(st.detail);
      return {
        name: st.name,
        // A finding that cannot explain this problem is worth a look, never "the problem".
        state: st.offPath && st.state === "fail" ? ("warn" as const) : st.state,
        word: st.offPath ? "Unrelated" : undefined,
        short: st.offPath ? `${short} Not on the data path.` : short,
        more: st.detail.length > short.length + 2 ? st.detail : undefined,
        query: q,
      };
    });
  const act = async (path: string) => {
    setBusy(true);
    setActError(null);
    try {
      await api.post(path);
      reload();
    } catch (e) {
      setActError(e);
    } finally {
      setBusy(false);
    }
  };
  const change = `/changes/new?${new URLSearchParams({ issueId: i.id, title: i.title, ...(i.customer_id ? { customerId: i.customer_id } : {}) })}`;
  const timeline: Array<[string, string]> = [
    ["Last event seen", clock(data.lastEvent, tz)],
    ["First failed check", clock(data.firstFailed, tz)],
    ["Detected by OpsX", clock(i.opened_at, tz)],
    ["Investigation done", clock(inv?.ranAt ?? null, tz)],
    ...(i.notified_at
      ? ([["Leads notified", clock(i.notified_at, tz)]] as Array<
          [string, string]
        >)
      : []),
    ...(i.acknowledged_at
      ? ([["Acknowledged", clock(i.acknowledged_at, tz)]] as Array<
          [string, string]
        >)
      : []),
    // The expectation was changed while this issue was open (e.g. a new licence limit).
    ...data.events
      .filter((e) => e.action === "issue.expectation_changed")
      .map(
        (e) =>
          [
            `Expected value changed ${e.detail?.from ?? "?"} → ${e.detail?.to ?? "?"}${i.unit ? ` ${i.unit}` : ""} · ${e.actor_label}`,
            clock(e.at, tz),
          ] as [string, string],
      ),
    [
      "Verified recovery",
      i.closed_at
        ? clock(i.closed_at, tz)
        : i.healthy_streak
          ? `${i.healthy_streak} of 3 checks`
          : "—",
    ],
  ];
  return (
    <>
      <Topbar
        crumbs={[
          "Issues",
          `Why is this ${stateLabel ?? i.condition.charAt(0).toUpperCase() + i.condition.slice(1)}?`,
        ]}
      />
      <section className="card stack verdict">
        <div className="meta">
          <StateBadge value={state} label={stateLabel} />
          <span>
            Evidence {(EVIDENCE[i.evidence] ?? i.evidence).toLowerCase()} ·{" "}
            {clock(i.last_seen_at, tz)}
          </span>
          <span>
            {i.customer_name ?? `Shared · ${i.connection_name}`} · {data.label}
          </span>
          {i.subject && <span className="mono">{i.subject}</span>}
        </div>
        <h1>{reading.verdict}</h1>
        <FactStrip facts={reading.facts} />
        {reading.limit && (
          <LimitBar
            {...reading.limit}
            tone={
              state === "healthy"
                ? "ok"
                : state === "unknown"
                  ? "muted"
                  : undefined
            }
          />
        )}
        {!i.closed_at && (grouped?.cause || inv) && (
          <p className="cause">
            <strong>Probable cause (not confirmed):</strong>{" "}
            {grouped?.cause
              ? `${grouped.cause[0].toUpperCase()}${grouped.cause.slice(1)}.`
              : firstSentence(inv!.conclusion)}
          </p>
        )}
        {data.situation && data.situation.members > 1 && (
          <p className="small muted">
            One of {data.situation.members} alarms in{" "}
            <Link to={`/issues/situations/${data.situation.id}`}>
              {data.situation.title}
            </Link>
            {data.situation.root_issue_id === i.id
              ? " · this alarm is its probable root cause"
              : ""}
          </p>
        )}
        {!i.closed_at && (
          <SeenBefore
            data={
              data.situation?.seen_before as SeenBeforeData | null | undefined
            }
          />
        )}
        <ErrorNote error={actError} />
        {canAct && (
          <div className="row" style={{ gap: 8 }}>
            {data.situation && data.situation.members > 1 ? (
              <Link
                className="btn btn-primary"
                to={`/issues/situations/${data.situation.id}`}
              >
                Open situation ({data.situation.members} alarms)
              </Link>
            ) : (
              !i.acknowledged_at &&
              !i.closed_at && (
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => act(`/situations/${i.id}/acknowledge`)}
                >
                  Acknowledge
                </button>
              )
            )}
            {data.situation &&
              data.situation.members > 1 &&
              !i.acknowledged_at &&
              !i.closed_at && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => act(`/situations/${i.id}/acknowledge`)}
                >
                  Acknowledge
                </button>
              )}
            <details className="more-menu">
              <summary className="btn" aria-label="More actions">
                More ▾
              </summary>
              <div className="menu">
                <button
                  disabled={busy}
                  onClick={() => act(`/issues/${i.id}/investigate`)}
                >
                  {busy ? "Working…" : "Re-run investigation"}
                </button>
                <Link to={change}>Request a change (approval)</Link>
                <Link
                  to={
                    i.customer_id
                      ? `/topology/impact?customer=${i.customer_id}&issue=${i.id}`
                      : "/topology"
                  }
                >
                  See the impact
                </Link>
                <Link to="/reports">Report</Link>
              </div>
            </details>
          </div>
        )}
      </section>
      <div className="split">
        <div className="main-col stack">
          <Section
            title="What OpsX checked"
            sub={
              inv
                ? `Playbook "${inv.title}" · read-only · ran ${clock(inv.ranAt, tz)}`
                : "Not investigated yet"
            }
            actions={
              canAct && (
                <button
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => act(`/issues/${i.id}/investigate`)}
                >
                  Re-run
                </button>
              )
            }
          >
            {steps.length ? (
              <Checked steps={steps} />
            ) : (
              <p className="muted small">No steps recorded.</p>
            )}
          </Section>
          <Observed d={data} />
        </div>
        <div className="side-col stack">
          <Section title="Impact">
            {data.impact.map((m) => (
              <div
                key={m.who}
                className="row small"
                style={{ justifyContent: "space-between", gap: 8 }}
              >
                <span>{m.who}</span>
                <span className={EFFECT_TONE[m.effect] ?? ""}>
                  {m.effect} · {m.note}
                </span>
              </div>
            ))}
            {data.sameCause > 0 && (
              <span className="small muted">
                {data.sameCause} more alarm(s) in the same situation.
              </span>
            )}
          </Section>
          <Section title="Timeline">
            {timeline.map(([k, v]) => (
              <div
                key={k}
                className="row small"
                style={{ justifyContent: "space-between", gap: 8 }}
              >
                <span className="muted">{k}</span>
                <span className="mono">{v}</span>
              </div>
            ))}
          </Section>
          <Section title="Suggested next checks">
            {inv?.next?.length ? (
              <ol
                className="small"
                style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}
              >
                {inv.next.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ol>
            ) : (
              <p className="small muted">
                Run the investigation to get suggestions.
              </p>
            )}
            <Link className="small" to="/playbooks">
              Save these steps as a playbook →
            </Link>
          </Section>
        </div>
      </div>
      {data.map && <CauseMap m={data.map} />}
    </>
  );
}
