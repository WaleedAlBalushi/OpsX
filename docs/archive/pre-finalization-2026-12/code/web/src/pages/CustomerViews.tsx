import { useState } from "react";
import { Disclosure } from "../console/ds";
import { Pill, since, StateIcon } from "../console/ui";
import { Card, crossingTime, HealthStrip, Legend, Meter, More, Runway, size, sizeParts, Tag, toneOfCondition, Value, type DeckTone } from "../console/deck";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Section,
  StateBadge,
} from "../kit";
import { ago } from "./Baseline";

// Customer · Assurance profile. Owner API: GET /api/customers/:id/profile.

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
      <CustomerDashboard data={data} strip={strip} worst={worst} />
      <Disclosure title="How this customer is checked" note={`${stages.length} stages, from connection to recovery`}>
        <div className="pipeline">
          {stages.map((st, i) => (
            <div key={st.title} className={`stage ${st.tone ?? ""}`}>
              <span className="num">{String(i + 1).padStart(2, "0")}</span>
              <strong style={{ fontSize: 14 }}>{st.title}</strong>
              <span className={`small ${st.tone ? `tone-${st.tone}` : "muted"}`}>{st.value}</span>
            </div>
          ))}
        </div>
      </Disclosure>
      <Disclosure title="All expectations" note={`${items.length} approved`}>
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
      </Disclosure>
    </>
  );
}

interface Env {
  id: string;
  name: string;
  customerId: string | null;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  lastRead: string | null;
  resources: { cpuPercent: number | null; memPercent: number | null; disk: { mount: string; usedPercent: number | null } | null } | null;
}
interface Allowance {
  id: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  hoursElapsed: number;
  projection: { value: number; confidence: string } | null;
  normal: number | null;
}
const SEARCH_KINDS = ["scheduled_search"];

// The customer's dashboard: a strip of answers, the data path, ingestion, 30 days of check health, Splunk servers,
// what needs attention and what changed. Every number comes from the profile, overview and ingestion APIs.
function CustomerDashboard({
  data,
  strip,
  worst,
}: {
  data: Profile;
  strip: (area: string) => Array<{ day: string; value: number | null }>;
  worst: (area: string) => Profile["items"][number] | undefined;
}) {
  const id = data.customer.id;
  const ov = useLoad(
    () => api.get<{ environments: Env[]; activity: Array<{ key: string; at: string; kind: string; title: string; condition: string; to: string }> }>(`/console/overview?hours=168&customerId=${id}`),
    [id],
  );
  const fleet = useLoad(() => api.get<{ allowances: Allowance[]; capacity: Array<{ customerId: string | null; quotaBytes: number | null }> }>(`/ingestion/fleet?customerId=${id}`), [id]);
  const envs = ov.data?.environments ?? [];
  const allowances = [...(fleet.data?.allowances ?? [])].sort((a, b) => (b.projection?.value ?? b.usedMib ?? 0) / b.allowedMib - (a.projection?.value ?? a.usedMib ?? 0) / a.allowedMib);
  const top = allowances[0];
  const licence = fleet.data?.capacity.find((k) => k.quotaBytes)?.quotaBytes ?? null;
  const t = data.areas.telemetry;
  const items = data.items;
  const searches = items.filter((i) => SEARCH_KINDS.includes(i.kind));
  const sources = items.filter((i) => i.area === "telemetry");
  const okOf = (list: typeof items) => list.filter((i) => i.state === "healthy").length;
  const badOf = (list: typeof items) => list.filter((i) => i.state === "broken" || i.state === "degraded").length;
  const toneList = (list: typeof items): DeckTone => (!list.length ? "unk" : list.some((i) => i.state === "broken") ? "bad" : badOf(list) ? "warn" : list.some((i) => i.state === "unknown") ? "unk" : "ok");
  const attention = items.filter((i) => ["broken", "degraded", "unknown"].includes(i.state));
  const estPct = top?.projection ? Math.round((top.projection.value / top.allowedMib) * 100) : null;
  const estTone: DeckTone = !top ? "unk" : (top.percent ?? 0) >= 100 ? "bad" : (estPct ?? 0) > 100 ? "warn" : "ok";
  const healthyEnvs = envs.filter((e) => e.reachable && e.health === "healthy").length;
  const cross = top ? crossingTime(top.usedMib, top.projection?.value ?? null, top.allowedMib, top.hoursElapsed) : null;
  const AREA_ROWS: Array<[string, string]> = [["telemetry", "Telemetry"], ["service", "Ingestion & SIEM"], ["infrastructure", "Infrastructure"]];
  return (
    <div className="dk-page">
      <div className="dk-kpis">
        <Link to={`/customers/${id}?tab=telemetry`}>
          <span className="dk-label">Telemetry</span>
          <Value value={t.total ? `${t.healthy}/${t.total}` : "—"} unit="checks healthy" />
          <span className="dk-note">{worst("telemetry")?.label ?? (t.total ? "All reporting" : "No approved checks")}</span>
        </Link>
        <Link to={`/customers/${id}?tab=ingestion`}>
          <span className="dk-label">Ingestion by midnight</span>
          <span className={`dk-value t-${estTone === "ok" ? "" : estTone}`}>{estPct !== null ? estPct : "—"}<small>{estPct !== null ? "% of allowance" : top ? "too early" : "no allowance"}</small></span>
          <span className="dk-note">{top ? `${size(top.usedMib)} of ${size(top.allowedMib)} so far · ${top.index}` : "Approve an allowance to compare"}</span>
        </Link>
        <Link to={`/customers/${id}?tab=siem`}>
          <span className="dk-label">Splunk health</span>
          <Value value={envs.length ? `${healthyEnvs}/${envs.length}` : "—"} unit="healthy" />
          <span className="dk-note">{envs.find((e) => !e.reachable) ? "Integration unavailable" : envs.length ? envs.map((e) => e.name).join(", ") : "Not connected"}</span>
        </Link>
        <Link to="/issues">
          <span className="dk-label">Open alarms</span>
          <Value value={data.openIssues} />
          <span className="dk-note">{data.openIssues ? "See Issues & Investigations" : "Nothing open"}</span>
        </Link>
        <Link to="/issues">
          <span className="dk-label">Verified recoveries</span>
          <Value value={data.verifiedRecoveries} unit="in 7 days" />
          <span className="dk-note">Each confirmed by fresh healthy checks</span>
        </Link>
      </div>

      <div className="dk-row">
        <Card title="Data path" action={<More to={`/customers/${id}?tab=topology`}>Topology</More>}>
          <span className="dk-note" style={{ marginTop: -6 }}>Where this customer's telemetry goes, and the state of each step</span>
          <div className="dk-path">
            {[
              { kind: "Sources", value: sources.length ? `${okOf(sources)}/${sources.length}` : "—", state: sources.length ? `${badOf(sources)} not healthy` : "none approved", tone: toneList(sources), to: `/customers/${id}?tab=telemetry` },
              ...(envs.length
                ? envs.map((e) => ({ kind: "Splunk", value: e.name, state: e.reachable ? (e.health === "healthy" ? "Healthy" : e.healthNote ?? e.health) : "Integration unavailable", tone: (e.reachable ? toneOfCondition(e.health) : "unk") as DeckTone, to: `/infrastructure/${e.id}` }))
                : [{ kind: "Splunk", value: "—", state: "Not connected", tone: "unk" as DeckTone, to: "/connections" }]),
              { kind: "Scheduled searches", value: searches.length ? `${okOf(searches)}/${searches.length}` : "—", state: searches.length ? `${badOf(searches)} failing` : "none approved", tone: toneList(searches), to: "/splunk/searches" },
            ].map((n, i, all) => (
              <div key={`${n.kind}${i}`}>
                <Link className={`dk-node t-${n.tone}`} to={n.to}>
                  <span><span>{n.kind}</span><Tag tone={n.tone}>{n.tone === "ok" ? "OK" : n.tone === "unk" ? "Unknown" : n.tone === "bad" ? "Broken" : "Degraded"}</Tag></span>
                  <b>{n.value}</b>
                  <span className="dk-note">{n.state}</span>
                </Link>
                {i < all.length - 1 && (
                  <svg className="arrow" width="28" height="16" viewBox="0 0 28 16" aria-hidden="true"><path d="M3 8h19M17 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                )}
              </div>
            ))}
          </div>
        </Card>
        <Card title="Ingestion today" tag={top ? <Tag tone={estTone}>{estTone === "bad" ? "Over" : estTone === "warn" ? (cross ? `May pass ≈ ${cross}` : "May pass") : "Within allowance"}</Tag> : null} action={<More to={`/customers/${id}?tab=ingestion`}>Details</More>}>
          {!fleet.data ? <Loading /> : !top ? (
            <p className="dk-text">No daily allowance is approved for this customer, so usage isn't compared with anything.</p>
          ) : (
            <>
              <Value value={sizeParts(top.usedMib)[0]} unit={`${sizeParts(top.usedMib)[1]} of ${size(top.allowedMib)}`} />
              <Runway used={top.usedMib} estimate={top.projection?.value ?? null} allowance={top.allowedMib} licence={licence ? licence / 1024 / 1024 : null} />
              <div className="dk-tiles">
                <span className="dk-tile">By midnight<b className={estTone === "warn" || estTone === "bad" ? `t-${estTone}` : undefined}>{top.projection ? size(top.projection.value) : "too early"}</b></span>
                <span className="dk-tile">Median day<b>{top.normal !== null ? size(top.normal) : "learning"}</b></span>
              </div>
              <span className="dk-note">The allowance is set in OpsX. The Splunk licence limit is separate.</span>
            </>
          )}
        </Card>
      </div>

      <div className="dk-row even">
        <Card title="Last 30 days" action={<More to={`/customers/${id}?tab=evidence`}>Evidence</More>}>
          <span className="dk-note" style={{ marginTop: -6 }}>Share of healthy checks per day</span>
          <div className="dk-strips">
            {AREA_ROWS.map(([k, label]) => {
              const days = strip(k);
              const today = days[days.length - 1]?.value;
              return (
                <div key={k}>
                  <span>{label}</span>
                  <HealthStrip days={days} label={label} />
                  <span>{today == null ? "—" : `${Math.round(today)}%`}</span>
                </div>
              );
            })}
          </div>
          <Legend items={[{ tone: "ok", name: "All healthy" }, { tone: "warn", name: "Some failed" }, { tone: "bad", name: "Under 90%" }, { tone: "unk", name: "No checks" }]} />
        </Card>
        <Card title="Splunk servers" action={<More to="/splunk/performance">Splunk Operations</More>}>
          {!ov.data ? <Loading /> : envs.length === 0 ? (
            <p className="dk-text">No Splunk connected for this customer.</p>
          ) : (
            <div className="dk-servers">
              <div className="dk-server head"><span>Environment</span><span>Busiest CPU</span><span>Memory</span><span>Fullest disk</span></div>
              {envs.map((e) => {
                const r = e.resources;
                const m = (v: number | null | undefined) => (
                  <span>
                    <b>{v == null ? "—" : `${Math.round(v)}%`}</b>
                    <Meter percent={v ?? null} tone={(v ?? 0) >= 95 ? "bad" : (v ?? 0) >= 85 ? "warn" : "ok"} label="use" />
                  </span>
                );
                return (
                  <Link key={e.id} className="dk-server" to={`/infrastructure/${e.id}`}>
                    <span><strong>{e.name}</strong><Pill state={e.reachable ? e.health : "unknown"} label={e.reachable ? undefined : "Integration unavailable"} /></span>
                    {m(r?.cpuPercent)}
                    {m(r?.memPercent)}
                    {m(r?.disk?.usedPercent)}
                  </Link>
                );
              })}
            </div>
          )}
          <span className="dk-note">A dash means no fresh reading from Splunk, not zero.</span>
        </Card>
      </div>

      <div className="dk-row even">
        <Card title="Needs attention" action={<More to="/issues">Issues & Investigations</More>}>
          {attention.length === 0 ? (
            <div className="dk-calm">
              <span className="dk-issue-icon t-ok"><StateIcon state="healthy" /></span>
              <span>
                <strong>{items.length ? "Every check is healthy" : "Nothing checked yet"}</strong>
                <span className="dk-note">{items.length ? `${items.length} approved expectations with fresh evidence · ${data.verifiedRecoveries} verified recover${data.verifiedRecoveries === 1 ? "y" : "ies"} in 7 days` : "Approve expectations in Setup to start checking."}</span>
              </span>
            </div>
          ) : (
            <ul className="dk-list">
              {attention.slice(0, 5).map((i) => (
                <li key={i.id}>
                  <Link className="dk-issue" to={i.issue_id ? `/issues/${i.issue_id}` : "/issues"}>
                    <span className={`dk-issue-icon t-${toneOfCondition(i.state)}`}><StateIcon state={i.state} /></span>
                    <span><strong>{i.label}</strong><small>{i.actual ?? i.explanation ?? i.subject}</small></span>
                    <time>{i.evaluated_at ? ago(i.evaluated_at) : ""}</time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent activity" action={<More to="/issues/changed">What changed</More>}>
          {!ov.data ? <Loading /> : ov.data.activity.length === 0 ? (
            <p className="dk-text">No problem opened or closed in the last 7 days.</p>
          ) : (
            <ul className="dk-list">
              {ov.data.activity.slice(0, 5).map((e) => (
                <li key={e.key}>
                  <Link className="dk-issue" to={e.to}>
                    <span className={`dk-issue-icon t-${e.kind === "recovered" ? "ok" : e.kind === "review" ? "unk" : toneOfCondition(e.condition)}`}><StateIcon state={e.kind === "recovered" ? "healthy" : e.condition} /></span>
                    <span><strong>{e.title}</strong><small>{e.kind === "recovered" ? "Verified recovered" : e.kind === "opened" ? "Opened" : e.kind === "review" ? "Waiting for review" : "Connection failure"}</small></span>
                    <time>{since(e.at)}</time>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

// --- Topology: "How does this customer's data travel, and where does it stop?" -------------------
