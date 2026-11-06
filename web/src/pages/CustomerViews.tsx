import { useState } from "react";
import { Block, Disclosure, DrillRow } from "../console/ds";
import { Pill } from "../console/ui";
import { Visibility } from "../console/Visibility";
import { Link } from "react-router-dom";
import { api } from "../api";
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

const AREAS: Array<{
  key: "service" | "telemetry" | "infrastructure";
  title: string;
  to: string;
}> = [
  { key: "service", title: "Ingestion & SIEM", to: "/ingestion" },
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
  const overall = (["service", "telemetry", "infrastructure"] as const).map((k) => data.areas[k].condition);
  const pill = (c: string | null | undefined, label?: string) => <Pill state={c ?? null} label={label ?? (c ? undefined : "Not checked")} />;
  const note = (key: "service" | "telemetry" | "infrastructure", fine: string) => {
    const w = worst(key);
    return w ? `${w.label}: ${w.actual ?? w.state}` : data.areas[key].total ? fine : "No approved checks yet";
  };
  const id = data.customer.id;
  const t = data.areas.telemetry;
  const open = data.openIssues;
  return (
    <>
      <div className="ds-work">
        <div className="ds-main">
          <Block title="Operational condition" note={open ? `${open} open alarm${open > 1 ? "s" : ""}` : overall.some(Boolean) ? "No open alarms" : "Nothing checked yet"}>
            <div className="ds-group-card">
              <DrillRow to={`/customers/${id}?tab=telemetry`} label="Telemetry" state={pill(t.condition)}>
                {t.total ? `${t.healthy} of ${t.total} checks healthy. ` : ""}{worst("telemetry") ? note("telemetry", "") : ""}
              </DrillRow>
              <DrillRow to={`/customers/${id}?tab=ingestion`} label="Ingestion" state={pill(data.areas.service.condition)}>
                {note("service", "Within the daily allowance")}
              </DrillRow>
              <DrillRow to={`/customers/${id}?tab=siem`} label="Splunk" state={pill(data.areas.infrastructure.condition)}>
                {conns.length ? `${conns.map((k) => k.name).join(", ")}. ${note("infrastructure", "Healthy")}` : "No Splunk connected"}
              </DrillRow>
              <DrillRow to={`/customers/${id}?tab=aws`} label="AWS" state={<span className="small muted">Not connected</span>}>
                No AWS evidence yet
              </DrillRow>
              <DrillRow to={`/customers/${id}?tab=topology`} label="Topology" state={<span className="small muted">View</span>}>
                How this customer's resources connect
              </DrillRow>
              <DrillRow to={`/customers/${id}?tab=evidence`} label="Evidence" state={<span className="small muted">Reports</span>}>
                {`${fresh.length} of ${evaluated.length} checks verifiable now · ${data.verifiedRecoveries} verified recover${data.verifiedRecoveries === 1 ? "y" : "ies"} in 7 days`}
              </DrillRow>
            </div>
          </Block>
        </div>
        <div className="ds-rail">
          <Visibility customerId={customerId} compact />
        </div>
      </div>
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
      <Disclosure title="30-day trend" note="Share of healthy checks per day">
        {(["service", "telemetry"] as const).map((k) => (
          <div key={k}>
            <span className="small muted">{AREAS.find((x) => x.key === k)?.title}</span>
            <DayStrip days={strip(k)} label={`${k}, last 30 days`} />
          </div>
        ))}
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

// --- Topology: "How does this customer's data travel, and where does it stop?" -------------------
