import { Link } from "react-router-dom";
import { api } from "../api";
import { EmptyState, Skeleton } from "../console/ds";
import {
  crossingTime,
  DailyBars,
  Legend,
  Meter,
  Segments,
  size,
  sizeParts,
  Tag,
  toneOfCondition,
} from "../console/deck";
import { NoData, Pane, Spark, Stat, StatusHistory } from "../console/pane";
import { Heading, Pill, since, StateIcon, toneFor } from "../console/ui";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import type { HistoryRow } from "../console/pane";
import { useScope } from "../scope";
import { ErrorNote, useLoad } from "../ui";
import { LEVEL_LABEL, type Situation } from "./Situations";

// Overview. Primary question: "What needs my attention right now?" (docs/UI_MODERNIZATION_PLAN.md, Phase 2 benchmark).
// Verdict first, then four stats that open their evidence, the work (attention list) beside what changed, the fleet's
// condition over the window, then where to look next (customers, Splunk servers, ingestion). Real data only: a missing
// value is "—" or hatched, never zero or healthy.
// Owner APIs: GET /api/console/overview, /api/console/overview/history, /api/situations, /api/monitoring-states,
// /api/ingestion/fleet.

interface Cell {
  condition: string | null;
  note: string;
  to: string;
}
interface Data {
  hours: number;
  summary: {
    customers: number;
    attention: number;
    situations: number;
    splunkProblems: number;
    environments: number;
    sourcesAffected: number;
    unverifiable: number;
  };
  matrix: Array<{
    id: string;
    name: string;
    status: string;
    splunk: string | null;
    telemetry: Cell;
    siem: Cell;
    ingestion: Cell;
    infrastructure: Cell;
    active: number;
  }>;
  activity: Array<{
    key: string;
    at: string;
    kind: string;
    title: string;
    condition: string;
    customer: string | null;
    to: string;
  }>;
}

function Tile({ c }: { c: Cell }) {
  return (
    <Link
      to={c.to}
      className={`cx-tile ${c.condition ? `cx-${toneFor(c.condition)}` : "cx-none"}`}
    >
      <Pill state={c.condition} />
      {c.condition !== "healthy" && <small>{c.note}</small>}
    </Link>
  );
}

const KIND_WORD: Record<string, string> = {
  opened: "Opened",
  recovered: "Verified recovered",
  connection: "Connection failure",
  review: "Monitoring gap",
};
const clock = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

// First use: the four steps that take OpsX from empty to checking, each marked done from real state.
function FirstRun() {
  const { rows } = usePortfolio();
  const customers = rows?.length ?? 0;
  const steps: Array<{
    title: string;
    note: string;
    to: string;
    done: boolean;
  }> = [
    {
      title: "Register a customer",
      note: "Who you are monitoring.",
      to: "/connections",
      done: customers > 0,
    },
    {
      title: "Connect their Splunk",
      note: "Read-only access. OpsX never changes anything there.",
      to: "/connections",
      done: false,
    },
    {
      title: "Review what discovery found",
      note: "OpsX proposes indexes, hosts and log types. You decide what is expected.",
      to: "/connections/baselines",
      done: false,
    },
    {
      title: "Start checking",
      note: "Approved expectations are checked on a schedule. Problems appear here.",
      to: "/",
      done: false,
    },
  ];
  return (
    <>
      <Heading
        title="Set up your first environment"
        sub="OpsX shows what it can prove about each customer's monitoring. Nothing shows until it has evidence."
      />
      <ol className="ov-steps">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? "done" : undefined}>
            <Link to={s.to}>{s.title}</Link>
            <span>{s.done ? "Done" : s.note}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

const ATTENTION_MAX = 6;
const CARDS_MAX = 8;

interface Env {
  id: string;
  name: string;
  customerId: string | null;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  lastRead: string | null;
  infrastructure: { condition: string; note: string };
  resources: {
    cpuPercent: number | null;
    memPercent: number | null;
    disk: { mount: string; usedPercent: number | null } | null;
  } | null;
}
interface States {
  counts: Record<
    | "not_reporting"
    | "cannot_evaluate"
    | "no_check"
    | "proposed"
    | "undecided"
    | "reporting",
    number
  >;
}
interface Allowance {
  id: string;
  customerId: string;
  customer: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  hoursElapsed: number;
  projection: { value: number; confidence: string } | null;
  signal: string;
  normal: number | null;
  days: Array<{ day: string; mib: number | null }>;
}

const ageWord = (iso: string) => since(iso);

// The allowance that most deserves a look: over, then on course to pass, then fullest.
function riskOf(a: Allowance): number {
  if ((a.percent ?? 0) >= 100) return 3;
  if (a.projection && a.projection.value > a.allowedMib) return 2;
  if ((a.percent ?? 0) >= 80 || a.signal === "high" || a.signal === "low")
    return 1;
  return 0;
}

function IngestionFocus({ a, count }: { a: Allowance; count: number }) {
  const risk = riskOf(a);
  const est = a.projection?.value ?? null;
  const pct = est !== null ? Math.round((est / a.allowedMib) * 100) : null;
  const cross = crossingTime(a.usedMib, est, a.allowedMib, a.hoursElapsed);
  const vsNormal =
    a.normal && est !== null ? Math.round((est / a.normal - 1) * 100) : null;
  const tone = risk >= 3 ? "bad" : risk ? "warn" : "ok";
  return (
    <Pane
      span={12}
      title={
        risk >= 3
          ? `${a.customer} is over its ${a.index} allowance today`
          : risk === 2
            ? `${a.customer} may pass its ${a.index} allowance${cross ? ` around ${cross}` : " today"}`
            : `Ingestion today · ${a.customer} · ${a.index}`
      }
      meta={`Daily use against the approved allowance · last ${a.days.length} days + today · ${count > 1 ? `the allowance most at risk of ${count}` : "the only allowance"}`}
      link={{
        to: "/ingestion",
        label: count > 1 ? `All ${count} allowances` : "Ingestion & Licensing",
      }}
      source="Splunk licence usage, read by OpsX; estimate = today's measured pace to midnight"
    >
      <div className="op-ingest">
        <div>
          <p className="op-lead">
            <Tag tone={tone}>
              {risk >= 3
                ? "Over allowance"
                : risk === 2
                  ? "Risk to watch"
                  : risk
                    ? "Watch"
                    : "Within allowance"}
            </Tag>{" "}
            {a.usedMib === null
              ? "Today's use isn't measured yet."
              : risk >= 3
                ? "Today's use is already above the approved allowance."
                : est === null
                  ? "An end-of-day estimate needs at least 4 hours of today."
                  : est > a.allowedMib
                    ? `At the pace measured over ${Math.floor(Number(a.hoursElapsed))} hours, the day ends at ${pct}% of the allowance.`
                    : `At the current pace the day ends within the allowance (${pct}%).`}
            {vsNormal !== null && Math.abs(vsNormal) >= 10
              ? ` ${Math.abs(vsNormal)}% ${vsNormal > 0 ? "above" : "below"} a median day.`
              : ""}
          </p>
          <DailyBars
            days={a.days}
            allowance={a.allowedMib}
            today={{ used: a.usedMib, estimate: est }}
            height={170}
          />
          <Legend
            items={[
              { tone: "info", name: "Within allowance" },
              { tone: "warn", name: "Over allowance" },
              { tone: "est", name: "Today, estimate to midnight" },
              { tone: "limit", name: "Allowance" },
            ]}
          />
        </div>
        <dl className="op-facts">
          <div>
            <dt>Used so far</dt>
            <dd>{size(a.usedMib)}</dd>
            <span>
              {a.percent === null
                ? "not measured"
                : `${Math.round(a.percent)}% of ${size(a.allowedMib)}`}
            </span>
          </div>
          <div>
            <dt>By midnight</dt>
            <dd className={risk >= 2 ? "t-warn" : undefined}>
              {est !== null ? size(est) : "too early"}
            </dd>
            <span>
              {a.projection
                ? `${a.projection.confidence} confidence`
                : "needs 4 h of today"}
            </span>
          </div>
          <div>
            <dt>Median day</dt>
            <dd>{a.normal !== null ? size(a.normal) : "learning"}</dd>
            <span>finished days</span>
          </div>
          <div>
            <dt>Passes allowance</dt>
            <dd className={cross ? "t-warn" : undefined}>
              {cross ? `≈ ${cross}` : risk >= 3 ? "already" : "not today"}
            </dd>
            <span>on the estimate line</span>
          </div>
        </dl>
      </div>
    </Pane>
  );
}

interface History {
  hours: number;
  minutes: number;
  buckets: string[];
  customers: Array<{
    id: string;
    name: string;
    checks: number;
    cells: Record<string, string>;
    badBuckets: number;
  }>;
  flow: Record<string, { opened: number; recovered: number }>;
  firstCheck: string | null;
  workerGaps: Array<{ from: string; to: string; minutes: number }>;
}

export function Overview() {
  const { scope, customer, hours, tick } = useScope();
  const q = scope ? `customerId=${scope}` : "";
  const { data, error } = useLoad(
    () =>
      api.get<Data & { environments: Env[]; lastCheck: string | null }>(
        `/console/overview?hours=${hours}${q ? `&${q}` : ""}`,
      ),
    [scope, hours, tick],
  );
  const sit = useLoad(
    () => api.get<{ situations: Situation[] }>("/situations"),
    [tick],
  );
  const states = useLoad(
    () => api.get<States>(`/monitoring-states${q ? `?${q}` : ""}`),
    [scope, tick],
  );
  const fleet = useLoad(
    () =>
      api.get<{ allowances: Allowance[] }>(
        `/ingestion/fleet${q ? `?${q}` : ""}`,
      ),
    [scope, tick],
  );
  const hist = useLoad(
    () =>
      api.get<History>(
        `/console/overview/history?hours=${hours}${q ? `&${q}` : ""}`,
      ),
    [scope, hours, tick],
  );
  const situations = (sit.data?.situations ?? [])
    .filter((s) => !scope || s.customer_id === scope || !s.customer_id)
    .sort(
      (a, b) =>
        Number(b.condition === "broken") - Number(a.condition === "broken") ||
        new Date(a.opened_at).getTime() - new Date(b.opened_at).getTime(),
    );
  const s = data?.summary;
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  const envs = data?.environments ?? [];
  const c = states.data?.counts;
  const expected = c
    ? c.reporting + c.not_reporting + c.cannot_evaluate + c.no_check
    : 0;
  const allowances = [...(fleet.data?.allowances ?? [])].sort(
    (a, b) => riskOf(b) - riskOf(a) || (b.percent ?? -1) - (a.percent ?? -1),
  );
  const focus = allowances[0];
  const atRisk = allowances.filter((a) => riskOf(a) >= 2).length;
  const healthyEnvs = envs.filter(
    (e) => e.reachable && e.health === "healthy",
  ).length;
  const rows = [...(data?.matrix ?? [])].sort(
    (a, b) => b.active - a.active || a.name.localeCompare(b.name),
  );
  const title = s
    ? s.situations
      ? `${s.situations} problem${s.situations > 1 ? "s" : ""} need${s.situations > 1 ? "" : "s"} you`
      : atRisk
        ? `Nothing failing. ${atRisk === 1 ? "One ingestion risk is" : `${atRisk} ingestion risks are`} building.`
        : s.unverifiable
          ? `Nothing failing, ${s.unverifiable} check${s.unverifiable > 1 ? "s" : ""} can't be verified`
          : "Nothing needs you now"
    : "";
  const heroTone = s?.situations
    ? situations.some((x) => x.condition === "broken")
      ? "bad"
      : "warn"
    : atRisk
      ? "warn"
      : s?.unverifiable
        ? "unk"
        : "ok";
  const h = hist.data;
  const paused = (b: string) => {
    if (!h) return false;
    const t = new Date(b).getTime();
    const end = t + h.minutes * 60_000;
    if (h.firstCheck && end <= new Date(h.firstCheck).getTime()) return true;
    return h.workerGaps.some(
      (g) => new Date(g.from).getTime() < end && new Date(g.to).getTime() > t,
    );
  };
  const historyRows: HistoryRow[] = (h?.customers ?? [])
    .filter((x) => x.checks > 0)
    .sort((a, b) => b.badBuckets - a.badBuckets || a.name.localeCompare(b.name))
    .map((x) => ({
      id: x.id,
      name: x.name,
      to: `/customers/${x.id}`,
      cells: x.cells,
      note: `${x.checks} approved checks`,
    }));
  const unchecked = (h?.customers ?? []).filter((x) => x.checks === 0);
  const opened = h
    ? h.buckets.map((b) => h.flow[b]?.opened ?? (paused(b) ? null : 0))
    : [];
  const openedTotal = opened.reduce<number>((n, v) => n + (v ?? 0), 0);
  const recoveredTotal = h
    ? h.buckets.reduce((n, b) => n + (h.flow[b]?.recovered ?? 0), 0)
    : 0;
  const broken = situations.filter((x) => x.condition === "broken").length;
  const unreachable = envs.filter((e) => !e.reachable).length;
  const telemetryState = !c
    ? null
    : c.not_reporting
      ? "broken"
      : c.cannot_evaluate || c.no_check
        ? "unknown"
        : "healthy";
  const splunkState = !envs.length
    ? null
    : healthyEnvs === envs.length
      ? "healthy"
      : unreachable
        ? "unknown"
        : "degraded";
  const ingestState = !focus
    ? null
    : riskOf(focus) >= 3
      ? "broken"
      : riskOf(focus)
        ? "degraded"
        : "healthy";
  return (
    <>
      <Topbar crumbs={["Overview"]} />
      <ErrorNote error={error ?? sit.error} />
      {!data && !error && <Skeleton rows={8} />}
      {data && s && s.environments === 0 && <FirstRun />}
      {data && s && s.environments > 0 && (
        <div className="op-page">
          <header className="op-verdict">
            <div>
              <Tag tone={heroTone}>
                {heroTone === "ok"
                  ? "Healthy"
                  : heroTone === "bad"
                    ? "Broken"
                    : heroTone === "unk"
                      ? "Partly unverified"
                      : s.situations
                        ? "Degraded"
                        : "Watch"}
              </Tag>
              <h1>{title}</h1>
              <p>
                {customer
                  ? customer.name
                  : `${s.customers} customer${s.customers === 1 ? "" : "s"} monitored`}{" "}
                · {s.environments} Splunk environment
                {s.environments === 1 ? "" : "s"}
                {expected
                  ? ` · ${expected} expected source and service checks`
                  : ""}{" "}
                · window {span}
              </p>
            </div>
            <span
              className={`op-fresh ${data.lastCheck && Date.now() - new Date(data.lastCheck).getTime() < 15 * 60_000 ? "op-ok" : "op-unk"}`}
            >
              {data.lastCheck
                ? `Last successful check ${ageWord(data.lastCheck)} ago`
                : "No successful check yet"}
            </span>
          </header>

          <div className="op-grid">
            <div className="op-span-3">
              <Stat
                label="Alarms opened"
                state={
                  situations.length
                    ? broken
                      ? "broken"
                      : "degraded"
                    : "healthy"
                }
                stateLabel={situations.length ? "Problems open" : "None open"}
                value={h ? openedTotal : "—"}
                unit={`in ${span}`}
                context={
                  h
                    ? `${recoveredTotal} verified recovered in the same window`
                    : "Reading history…"
                }
                to="/issues"
                spark={
                  h && openedTotal > 0 ? (
                    <Spark
                      values={opened}
                      label={`Problems opened per ${h.minutes} minutes`}
                      tone="warn"
                    />
                  ) : undefined
                }
              />
            </div>
            <div className="op-span-3">
              <Stat
                label="Telemetry sources"
                state={telemetryState}
                stateLabel={
                  !c
                    ? "Reading…"
                    : c.not_reporting
                      ? `${c.not_reporting} not reporting`
                      : c.cannot_evaluate || c.no_check
                        ? "Partly unknown"
                        : "All reporting"
                }
                value={c ? c.reporting : "—"}
                unit={c ? `of ${expected} reporting` : undefined}
                context={
                  c
                    ? `${c.cannot_evaluate + c.no_check} without current evidence${c.proposed ? ` · ${c.proposed} waiting for review` : ""}`
                    : "Reading monitoring states…"
                }
                to="/telemetry"
                spark={
                  c && expected ? (
                    <Segments
                      label="Expected checks"
                      parts={[
                        { value: c.reporting, tone: "ok", name: "reporting" },
                        {
                          value: c.not_reporting,
                          tone: "bad",
                          name: "not reporting",
                        },
                        {
                          value: c.cannot_evaluate + c.no_check,
                          tone: "unk",
                          name: "no evidence",
                        },
                      ]}
                    />
                  ) : undefined
                }
              />
            </div>
            <div className="op-span-3">
              <Stat
                label="Splunk environments"
                state={splunkState}
                stateLabel={
                  !envs.length
                    ? undefined
                    : healthyEnvs === envs.length
                      ? "Healthy"
                      : unreachable
                        ? `${unreachable} unreachable`
                        : "Not healthy"
                }
                value={healthyEnvs}
                unit={`of ${envs.length} healthy`}
                context={
                  unreachable
                    ? "Unreachable = OpsX can't read it; not proof Splunk is down"
                    : "Splunk's own health report, read over REST"
                }
                to="/splunk"
              />
            </div>
            <div className="op-span-3">
              <Stat
                label="Ingestion today"
                state={ingestState}
                stateLabel={
                  !fleet.data
                    ? "Reading…"
                    : !focus
                      ? "No allowance"
                      : riskOf(focus) >= 3
                        ? "Over"
                        : riskOf(focus) === 2
                          ? "Risk to watch"
                          : riskOf(focus)
                            ? "Watch"
                            : "Within allowance"
                }
                value={focus ? sizeParts(focus.usedMib)[0] : "—"}
                unit={
                  focus
                    ? `${sizeParts(focus.usedMib)[1]} of ${size(focus.allowedMib)}`
                    : undefined
                }
                context={
                  focus
                    ? `${focus.customer} · ${focus.index}${focus.projection ? ` · ≈ ${size(focus.projection.value)} by midnight` : " · too early to estimate"}`
                    : "No daily allowance approved, so use isn't compared with anything"
                }
                to="/ingestion"
                spark={
                  focus ? (
                    <Meter
                      percent={focus.percent}
                      tone={
                        riskOf(focus) >= 3
                          ? "bad"
                          : riskOf(focus)
                            ? "warn"
                            : "info"
                      }
                      label="Used today"
                    />
                  ) : undefined
                }
              />
            </div>

            <Pane
              span={8}
              title="Needs attention"
              meta={
                situations.length
                  ? `${situations.length} open · broken first, then oldest`
                  : `Nothing open in ${customer ? customer.name : "any customer"}`
              }
              link={{
                to: "/issues",
                label:
                  situations.length > ATTENTION_MAX
                    ? `All ${situations.length} problems`
                    : "Issues & Investigations",
              }}
              source="OpsX situations: related alarms grouped, with the probable root level"
            >
              {situations.length === 0 ? (
                <div className="dk-calm">
                  <span className="dk-issue-icon t-ok">
                    <StateIcon state="healthy" />
                  </span>
                  <span>
                    <strong>No open problem</strong>
                    <span className="dk-note">
                      Checks still run every few minutes; anything new appears
                      here first.
                    </span>
                  </span>
                </div>
              ) : (
                <div className="op-queue">
                  {situations.slice(0, ATTENTION_MAX).map((x) => {
                    const t = toneOfCondition(x.condition);
                    return (
                      <Link
                        key={x.id}
                        className={`op-queue-row t-${t}`}
                        to={`/issues/situations/${x.id}`}
                      >
                        <span className={`dk-issue-icon t-${t}`}>
                          <StateIcon state={x.condition} />
                        </span>
                        <span className="op-queue-main">
                          <strong>{x.title}</strong>
                          <small>
                            {x.customer_name ?? "Shared Splunk"} ·{" "}
                            {LEVEL_LABEL[
                              x.analysis.level ?? x.root_level ?? ""
                            ] ?? "Level not known"}
                          </small>
                        </span>
                        <span className="op-queue-owner">
                          {x.assigned_to_name
                            ? `With ${x.assigned_to_name}`
                            : x.acknowledged_at
                              ? "Acknowledged"
                              : "Not taken"}
                        </span>
                        <time dateTime={x.opened_at}>{since(x.opened_at)}</time>
                      </Link>
                    );
                  })}
                </div>
              )}
            </Pane>

            <Pane
              span={4}
              title="What changed"
              meta={`Problems opened and recovered · last ${span}`}
              link={{ to: "/issues/changed", label: "Full history" }}
              source="Issue history recorded by OpsX"
            >
              {data.activity.length === 0 ? (
                <NoData
                  title="Nothing changed"
                  why={`No problem opened or closed in the last ${span}.`}
                />
              ) : (
                <ul className="op-feed">
                  {data.activity.slice(0, 6).map((e) => (
                    <li key={e.key}>
                      <Link to={e.to}>
                        <span
                          className={`op-dot t-${e.kind === "recovered" ? "ok" : e.kind === "review" ? "unk" : toneOfCondition(e.condition)}`}
                        />
                        <span>
                          <strong>{e.title}</strong>
                          <small>
                            {KIND_WORD[e.kind] ?? e.kind}
                            {e.customer ? ` · ${e.customer}` : ""}
                          </small>
                        </span>
                        <time dateTime={e.at}>{clock(e.at)}</time>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Pane>

            <Pane
              span={12}
              title="Assurance over time"
              meta={
                h
                  ? `Worst condition of each customer's approved checks · ${h.minutes}-minute buckets · last ${span}`
                  : "Reading…"
              }
              link={{ to: "/telemetry/history", label: "Reporting history" }}
              source="Stored OpsX check results (kept 30 days). A hatched bucket had no result; it is not counted as healthy."
              error={hist.error}
              loading={!h}
              empty={
                h && historyRows.length === 0
                  ? {
                      title: "No approved checks yet",
                      why: "Approve the expectations discovery proposed; their results appear here over time.",
                      action: (
                        <Link
                          className="btn btn-sm"
                          to="/connections/baselines"
                        >
                          Review expectations
                        </Link>
                      ),
                    }
                  : null
              }
              stale={
                h &&
                data.lastCheck &&
                Date.now() - new Date(data.lastCheck).getTime() > 15 * 60_000
                  ? `OpsX's last successful check was ${ageWord(data.lastCheck)} ago: the newest buckets may be empty because OpsX isn't checking, not because nothing happened.`
                  : null
              }
            >
              {h && (
                <>
                  <StatusHistory
                    rows={historyRows}
                    buckets={h.buckets}
                    minutes={h.minutes}
                    paused={paused}
                  />
                  {unchecked.length > 0 && (
                    <p className="op-meta">
                      Not shown, no approved checks yet:{" "}
                      {unchecked.map((x) => x.name).join(", ")}.
                    </p>
                  )}
                </>
              )}
            </Pane>

            <Pane
              span={7}
              title="Customer assurance"
              meta="Current condition by area · open problems"
              link={{ to: "/customers", label: `All ${rows.length} customers` }}
              source="Latest check results per area; Splunk = the customer's environment health"
            >
              {rows.length === 0 ? (
                <EmptyState
                  title="No customers yet"
                  action={
                    <Link className="btn btn-sm" to="/connections">
                      Register a customer
                    </Link>
                  }
                />
              ) : (
                <div className="ds-scroll">
                  <table className="cx-matrix op-matrix">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Telemetry</th>
                        <th>Splunk</th>
                        <th>Ingestion</th>
                        <th>Infrastructure</th>
                        <th className="num">Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 12).map((m) => (
                        <tr key={m.id}>
                          <td className="who">
                            <Link to={`/customers/${m.id}`}>{m.name}</Link>
                          </td>
                          <td>
                            <Tile c={m.telemetry} />
                          </td>
                          <td>
                            <Tile c={m.siem} />
                          </td>
                          <td>
                            <Tile c={m.ingestion} />
                          </td>
                          <td>
                            <Tile c={m.infrastructure} />
                          </td>
                          <td className="num">
                            <Link to={`/issues?customer=${m.id}`}>
                              {m.active}
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Pane>

            <Pane
              span={5}
              title="Splunk servers"
              meta="Busiest CPU · memory · fullest disk, now"
              link={{ to: "/splunk/performance", label: "Server performance" }}
              source="Splunk REST (server resource usage). Amber from 85%, red from 95%. — = no fresh reading, not zero."
            >
              <div className="dk-servers">
                <div className="dk-server head">
                  <span>Environment</span>
                  <span>CPU</span>
                  <span>Memory</span>
                  <span>Disk</span>
                </div>
                {envs.map((e) => {
                  const r = e.resources;
                  const m = (
                    v: number | null | undefined,
                    warn: number,
                    bad: number,
                  ) => (
                    <span>
                      <b>{v == null ? "—" : `${Math.round(v)}%`}</b>
                      <Meter
                        percent={v ?? null}
                        tone={
                          (v ?? 0) >= bad
                            ? "bad"
                            : (v ?? 0) >= warn
                              ? "warn"
                              : "ok"
                        }
                        label="use"
                      />
                    </span>
                  );
                  return (
                    <Link
                      key={e.id}
                      className="dk-server"
                      to={`/infrastructure/${e.id}`}
                    >
                      <span>
                        <strong>{e.name}</strong>
                        <Pill
                          state={e.reachable ? e.health : "unknown"}
                          label={
                            e.reachable ? undefined : "Integration unavailable"
                          }
                        />
                      </span>
                      {m(r?.cpuPercent, 85, 95)}
                      {m(r?.memPercent, 85, 95)}
                      {m(r?.disk?.usedPercent, 85, 95)}
                    </Link>
                  );
                })}
              </div>
            </Pane>

            {focus ? (
              <IngestionFocus a={focus} count={allowances.length} />
            ) : (
              <Pane
                span={12}
                title="Ingestion"
                meta="Daily use against an approved allowance"
                link={{ to: "/ingestion", label: "Ingestion & Licensing" }}
              >
                <NoData
                  title={
                    fleet.data
                      ? "No allowance to compare with"
                      : "Reading ingestion…"
                  }
                  why="Approve a daily allowance for a customer index to see use against it here."
                />
              </Pane>
            )}
          </div>
        </div>
      )}
    </>
  );
}
