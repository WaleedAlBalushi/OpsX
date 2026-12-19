import { Link } from "react-router-dom";
import { api } from "../api";
import { EmptyState, Skeleton } from "../console/ds";
import { Card, crossingTime, DailyBars, Legend, Meter, More, Segments, size, sizeParts, Tag, toneOfCondition, Value } from "../console/deck";
import { CustomerCard } from "./Customers";
import { Heading, Pill, since, StateIcon, toneFor } from "../console/ui";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { ErrorNote, useLoad } from "../ui";
import { LEVEL_LABEL, type Situation } from "./Situations";

// Overview. Primary question: "What needs my attention right now?" The title answers it, the list below it is the work,
// the matrix is where to look next. Nothing repeats a count the title already gave.
// Owner APIs: GET /api/console/overview, /api/situations, /api/monitoring-states.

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
  const steps: Array<{ title: string; note: string; to: string; done: boolean }> = [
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
  resources: { cpuPercent: number | null; memPercent: number | null; disk: { mount: string; usedPercent: number | null } | null } | null;
}
interface States {
  counts: Record<"not_reporting" | "cannot_evaluate" | "no_check" | "proposed" | "undecided" | "reporting", number>;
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
  if ((a.percent ?? 0) >= 80 || a.signal === "high" || a.signal === "low") return 1;
  return 0;
}

function IngestionHero({ a, count }: { a: Allowance; count: number }) {
  const risk = riskOf(a);
  const est = a.projection?.value ?? null;
  const pct = est !== null ? Math.round((est / a.allowedMib) * 100) : null;
  const cross = crossingTime(a.usedMib, est, a.allowedMib, a.hoursElapsed);
  const vsNormal = a.normal && est !== null ? Math.round((est / a.normal - 1) * 100) : null;
  const tone = risk >= 3 ? "bad" : risk ? "warn" : "ok";
  return (
    <Card
      tone={tone}
      title={
        risk >= 3
          ? `${a.customer} is over its ${a.index} allowance today`
          : risk === 2
            ? `${a.customer} may pass its ${a.index} allowance${cross ? ` around ${cross}` : " today"}`
            : `${a.customer} · ${a.index} ingestion today`
      }
      tag={<Tag tone={tone}>{risk >= 3 ? "Over allowance" : risk === 2 ? "Risk to watch" : risk ? "Watch" : "Within allowance"}</Tag>}
      action={<More to="/ingestion">{count > 1 ? `All ${count} allowances` : "Ingestion"}</More>}
    >
      <p className="dk-text">
        {a.usedMib === null
          ? "Today's use isn't measured yet."
          : risk >= 3
            ? "Today's use is already above the approved allowance."
            : est === null
              ? "An end-of-day estimate needs at least 4 hours of today."
              : est > a.allowedMib
                ? `At the pace measured over ${Math.floor(Number(a.hoursElapsed))} hours, the day ends at ${pct}% of the allowance.`
                : `At the current pace the day ends within the allowance (${pct}%).`}
        {vsNormal !== null && Math.abs(vsNormal) >= 10 ? ` That is ${Math.abs(vsNormal)}% ${vsNormal > 0 ? "above" : "below"} a median day.` : ""}
      </p>
      <div className="dk-hero-split">
        <div>
          <DailyBars days={a.days} allowance={a.allowedMib} today={{ used: a.usedMib, estimate: est }} height={170} />
          <Legend
            items={[
              { tone: "info", name: "Within allowance" },
              { tone: "warn", name: "Over allowance" },
              { tone: "est", name: "Today, estimate to midnight" },
              { tone: "limit", name: "Allowance" },
            ]}
          />
        </div>
        <div className="dk-tiles">
          <span className="dk-tile">Used so far<b>{size(a.usedMib)}</b><span>{a.percent === null ? "not measured" : `${Math.round(a.percent)}% of ${size(a.allowedMib)}`}</span></span>
          <span className="dk-tile">By midnight<b className={risk >= 2 ? "t-warn" : undefined}>{est !== null ? size(est) : "too early"}</b><span>{a.projection ? `${a.projection.confidence} confidence` : "needs 4 h of today"}</span></span>
          <span className="dk-tile">Median day<b>{a.normal !== null ? size(a.normal) : "learning"}</b><span>finished days</span></span>
          <span className="dk-tile">Passes allowance<b className={cross ? "t-warn" : undefined}>{cross ? `≈ ${cross}` : risk >= 3 ? "already" : "not today"}</b><span>on the estimate line</span></span>
        </div>
      </div>
    </Card>
  );
}

export function Overview() {
  const { scope, customer, hours, tick } = useScope();
  const q = scope ? `customerId=${scope}` : "";
  const { data, error } = useLoad(
    () => api.get<Data & { environments: Env[]; lastCheck: string | null }>(`/console/overview?hours=${hours}${q ? `&${q}` : ""}`),
    [scope, hours, tick],
  );
  const week = useLoad(() => api.get<Data>(`/console/overview?hours=168${q ? `&${q}` : ""}`), [scope, tick]);
  const sit = useLoad(() => api.get<{ situations: Situation[] }>("/situations"), [tick]);
  const states = useLoad(() => api.get<States>(`/monitoring-states${q ? `?${q}` : ""}`), [scope, tick]);
  const fleet = useLoad(() => api.get<{ allowances: Allowance[] }>(`/ingestion/fleet${q ? `?${q}` : ""}`), [scope, tick]);
  const { rows: portfolio } = usePortfolio();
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
  const expected = c ? c.reporting + c.not_reporting + c.cannot_evaluate + c.no_check : 0;
  const allowances = [...(fleet.data?.allowances ?? [])].sort((a, b) => riskOf(b) - riskOf(a) || (b.percent ?? -1) - (a.percent ?? -1));
  const focus = allowances[0];
  const atRisk = allowances.filter((a) => riskOf(a) >= 2).length;
  const recovered = (week.data?.activity ?? []).filter((e) => e.kind === "recovered");
  const healthyEnvs = envs.filter((e) => e.reachable && e.health === "healthy").length;
  const rows = [...(data?.matrix ?? [])].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  const title = s
    ? s.situations
      ? `${s.situations} problem${s.situations > 1 ? "s" : ""} need${s.situations > 1 ? "" : "s"} you`
      : atRisk
        ? `Nothing failing. ${atRisk === 1 ? "One ingestion risk is" : `${atRisk} ingestion risks are`} building.`
        : s.unverifiable
          ? `Nothing failing, ${s.unverifiable} check${s.unverifiable > 1 ? "s" : ""} can't be verified`
          : "Nothing needs you now"
    : "";
  const heroTone = s?.situations ? (situations.some((x) => x.condition === "broken") ? "bad" : "warn") : atRisk ? "warn" : s?.unverifiable ? "unk" : "ok";
  return (
    <>
      <Topbar crumbs={["Overview"]} />
      <ErrorNote error={error ?? sit.error} />
      {!data && !error && <Skeleton rows={8} />}
      {data && s && s.environments === 0 && <FirstRun />}
      {data && s && s.environments > 0 && (
        <div className="dk-page">
          <div className="dk-hero">
            <div>
              <Tag tone={heroTone}>{heroTone === "ok" ? "Healthy" : heroTone === "bad" ? "Broken" : heroTone === "unk" ? "Partly unverified" : s.situations ? "Degraded" : "Watch"}</Tag>
              <h1>{title}</h1>
              <p>
                {customer ? customer.name : `${s.customers} customer${s.customers === 1 ? "" : "s"} monitored`} · {s.environments} Splunk environment{s.environments === 1 ? "" : "s"}
                {expected ? ` · ${expected} expected source and service checks` : ""}
                {data.lastCheck ? ` · last successful check ${ageWord(data.lastCheck)} ago` : ""}
              </p>
            </div>
            <More to="/issues">Issues &amp; Investigations</More>
          </div>

          {situations.length > 0 && (
            <Card title="Needs attention" action={<More to="/issues">{situations.length > ATTENTION_MAX ? `All ${situations.length} problems` : "All problems"}</More>}>
              <div className="dk-issues">
                {situations.slice(0, ATTENTION_MAX).map((x) => {
                  const t = toneOfCondition(x.condition);
                  return (
                    <Link key={x.id} className={`dk-issue t-${t}`} to={`/issues/situations/${x.id}`}>
                      <span className={`dk-issue-icon t-${t}`}><StateIcon state={x.condition} /></span>
                      <span>
                        <strong>{x.title}</strong>
                        <small>
                          {x.customer_name ?? "Shared Splunk"} · {LEVEL_LABEL[x.analysis.level ?? x.root_level ?? ""] ?? "Level not known"} ·{" "}
                          {x.assigned_to_name ? `With ${x.assigned_to_name}` : x.acknowledged_at ? "Acknowledged" : "Not taken yet"}
                        </small>
                      </span>
                      <time dateTime={x.opened_at}>{since(x.opened_at)}</time>
                    </Link>
                  );
                })}
              </div>
            </Card>
          )}

          <div className="dk-grid4">
            <Card
              label="Telemetry visibility"
              tag={c ? <Tag tone={c.not_reporting ? "bad" : c.cannot_evaluate || c.no_check ? "unk" : "ok"}>{c.not_reporting ? "Not reporting" : c.cannot_evaluate || c.no_check ? "Partly unknown" : "Healthy"}</Tag> : null}
            >
              {!c ? <Skeleton rows={2} /> : (
                <>
                  <Value value={c.reporting} unit={`of ${expected} reporting`} />
                  <Segments
                    label="Expected checks"
                    parts={[
                      { value: c.reporting, tone: "ok", name: "reporting" },
                      { value: c.not_reporting, tone: "bad", name: "not reporting" },
                      { value: c.cannot_evaluate + c.no_check, tone: "unk", name: "no evidence" },
                    ]}
                  />
                  <span className="dk-note">
                    {c.not_reporting} not reporting · {c.cannot_evaluate + c.no_check} without evidence{c.proposed ? ` · ${c.proposed} waiting for review` : ""}
                  </span>
                  <More to="/telemetry">Telemetry</More>
                </>
              )}
            </Card>

            <Card
              label="Splunk health"
              tag={<Tag tone={healthyEnvs === envs.length ? "ok" : envs.some((e) => !e.reachable) ? "unk" : "warn"}>{healthyEnvs === envs.length ? "Healthy" : envs.some((e) => !e.reachable) ? "Integration unavailable" : "Not healthy"}</Tag>}
            >
              <Value value={healthyEnvs} unit={`of ${envs.length} environment${envs.length === 1 ? "" : "s"} healthy`} />
              <div className="dk-servers">
                {envs.slice(0, 3).map((e) => (
                  <span key={e.id} className="dk-strips">
                    <div>
                      <span>{e.name}</span>
                      <Meter percent={e.resources?.disk?.usedPercent ?? null} tone={(e.resources?.disk?.usedPercent ?? 0) >= 95 ? "bad" : (e.resources?.disk?.usedPercent ?? 0) >= 85 ? "warn" : "ok"} label={`${e.name} fullest disk`} />
                      <span>{e.resources?.disk?.usedPercent != null ? `${Math.round(e.resources.disk.usedPercent)}%` : "—"}</span>
                    </div>
                  </span>
                ))}
              </div>
              <span className="dk-note">Fullest disk per environment{envs.some((e) => !e.resources) ? " · — means no fresh server reading" : ""}</span>
              <More to="/siem">Splunk Operations</More>
            </Card>

            <Card
              label="Ingestion today"
              tag={focus ? <Tag tone={riskOf(focus) >= 3 ? "bad" : riskOf(focus) ? "warn" : "ok"}>{riskOf(focus) >= 3 ? "Over" : riskOf(focus) === 2 ? "Risk to watch" : riskOf(focus) ? "Watch" : "Within allowance"}</Tag> : null}
            >
              {!fleet.data ? <Skeleton rows={2} /> : !focus ? (
                <span className="dk-note">No daily allowance approved yet, so usage isn't compared with anything.</span>
              ) : (
                <>
                  <Value value={sizeParts(focus.usedMib)[0]} unit={`${sizeParts(focus.usedMib)[1]} of ${size(focus.allowedMib)}`} />
                  <Meter percent={focus.percent} tone={riskOf(focus) >= 3 ? "bad" : riskOf(focus) ? "warn" : "info"} label="Used today" />
                  <span className="dk-note">
                    {focus.customer} · {focus.index}
                    {focus.projection ? ` · estimate ${size(focus.projection.value)} by midnight` : " · too early to estimate"}
                  </span>
                </>
              )}
              <More to="/ingestion">Ingestion &amp; Licensing</More>
            </Card>

            <Card label="Open problems" tag={<Tag tone={situations.length ? (situations.some((x) => x.condition === "broken") ? "bad" : "warn") : "ok"}>{situations.length ? "Open" : "None"}</Tag>}>
              <Value value={situations.length} unit={situations.length === 1 ? "needs attention" : "need attention"} />
              <div className="dk-chips">
                <span className="dk-chip">{recovered.length} verified recover{recovered.length === 1 ? "y" : "ies"} · 7 days</span>
              </div>
              <span className="dk-note">{recovered[0] ? `Last recovery ${since(recovered[0].at)} ago` : "No recovery in the last 7 days"}</span>
              <More to="/issues">History</More>
            </Card>
          </div>

            {focus ? <IngestionHero a={focus} count={allowances.length} /> : (
              <Card title="Ingestion">
                <EmptyState title={fleet.data ? "No allowance to compare with" : "Reading ingestion…"}>Approve a daily allowance for a customer index to see usage against it here.</EmptyState>
              </Card>
            )}
          <div className="dk-row">
            <Card title="Customers" action={<More to="/customers">All {rows.length}</More>}>
              {rows.length === 0 ? (
                <EmptyState title="No customers yet" action={<Link className="btn btn-sm" to="/connections">Register a customer</Link>} />
              ) : rows.length <= CARDS_MAX ? (
                <div className="dk-custs" >
                  {rows.slice(0, 4).map((m) => (
                    <CustomerCard key={m.id} m={m} p={portfolio?.find((x) => x.id === m.id) ?? null} />
                  ))}
                </div>
              ) : (
                <div className="ds-scroll">
                  <table className="cx-matrix">
                    <thead>
                      <tr><th>Customer</th><th>Telemetry</th><th>Splunk</th><th>Ingestion</th><th className="num">Open</th></tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 12).map((m) => (
                        <tr key={m.id}>
                          <td className="who"><Link to={`/customers/${m.id}`}>{m.name}</Link></td>
                          <td><Tile c={m.telemetry} /></td>
                          <td><Tile c={m.siem} /></td>
                          <td><Tile c={m.ingestion} /></td>
                          <td className="num"><Link to="/issues">{m.active}</Link></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card title="Recent activity" action={<More to="/issues/changed">Full history</More>}>
              {data.activity.length === 0 ? (
                <div className="dk-calm">
                  <span className="dk-issue-icon t-ok"><StateIcon state="healthy" /></span>
                  <span><strong>Nothing changed</strong><span className="dk-note">No problem opened or closed in the last {span}.</span></span>
                </div>
              ) : (
                <ul className="dk-list">
                  {data.activity.slice(0, 4).map((e) => (
                    <li key={e.key}>
                      <Link className="dk-issue" to={e.to}>
                        <span className={`dk-issue-icon t-${e.kind === "recovered" ? "ok" : e.kind === "review" ? "unk" : toneOfCondition(e.condition)}`}>
                          <StateIcon state={e.kind === "recovered" ? "healthy" : e.condition} />
                        </span>
                        <span>
                          <strong>{e.title}</strong>
                          <small>{KIND_WORD[e.kind] ?? e.kind}{e.customer ? ` · ${e.customer}` : ""}</small>
                        </span>
                        <time dateTime={e.at}>{clock(e.at)}</time>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
            <Card title="Splunk environments" action={<More to="/siem/performance">Server performance</More>}>
              <div className="dk-servers">
                <div className="dk-server head"><span>Environment</span><span>Busiest CPU</span><span>Memory</span><span>Fullest disk</span></div>
                {envs.map((e) => {
                  const r = e.resources;
                  const m = (v: number | null | undefined, warn: number, bad: number) => (
                    <span>
                      <b>{v == null ? "—" : `${Math.round(v)}%`}</b>
                      <Meter percent={v ?? null} tone={(v ?? 0) >= bad ? "bad" : (v ?? 0) >= warn ? "warn" : "ok"} label="use" />
                    </span>
                  );
                  return (
                    <Link key={e.id} className="dk-server" to={`/infrastructure/${e.id}`}>
                      <span>
                        <strong>{e.name}</strong>
                        <Pill state={e.reachable ? e.health : "unknown"} label={e.reachable ? undefined : "Integration unavailable"} />
                      </span>
                      {m(r?.cpuPercent, 85, 95)}
                      {m(r?.memPercent, 85, 95)}
                      {m(r?.disk?.usedPercent, 85, 95)}
                    </Link>
                  );
                })}
              </div>
              <span className="dk-note">Read from Splunk REST. Amber from 85%, red from 95%. A dash means no fresh reading, not zero.</span>
            </Card>
        </div>
      )}
    </>
  );
}
