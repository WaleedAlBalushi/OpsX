import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Bars,
  KeyValues,
  Section,
  StateBadge,
  Steps,
  Topbar,
  timeLabel,
} from "../kit";
import type { InvestigationData } from "./Investigation";
import { WhyDetails } from "./Why";

// Issues · Why?  Primary question: "Why is this not Healthy, and what did OpsX already check?"
// Owner API: GET /api/issues/:id. Same page for every kind of issue.

interface Data {
  issue: {
    id: string;
    title: string;
    condition: string;
    evidence: string;
    explanation: string;
    detail: Parameters<typeof WhyDetails>[0]["detail"];
    investigation: InvestigationData | null;
    opened_at: string;
    last_seen_at: string;
    closed_at: string | null;
    notified_at: string | null;
    customer_id: string | null;
    customer_name: string | null;
    customer_status: string | null;
    connection_id: string | null;
    connection_name: string | null;
    timezone: string | null;
    kind: string | null;
    subject: string | null;
    expected_value: number | null;
    unit: string | null;
  };
  label: string;
  history: Array<{
    evaluated_at: string;
    condition: string;
    actual: string | null;
    silent_minutes: number | null;
    used_mib: number | null;
  }>;
  sameCause: number;
  changes: Array<{
    id: string;
    title: string;
    status: string;
    requested_at: string;
  }>;
  events: Array<{ at: string; actor_label: string; action: string }>;
}

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh evidence",
  stale: "Stale evidence",
  empty: "Search worked, no events",
  integration_failed: "Could not read evidence",
  not_configured: "Not configured",
  never_observed: "Never observed",
};

function Evidence({ d }: { d: Data }) {
  const i = d.issue;
  const tz = i.timezone ?? undefined;
  if (i.kind === "ingestion_allowance" && i.expected_value) {
    const pts = d.history.filter((h) => h.used_mib !== null);
    return (
      <Section
        title="Expected vs observed"
        sub={`MiB used today at each check · last 24 h · allowance ${i.expected_value} MiB/day`}
      >
        {pts.length ? (
          <Bars
            points={d.history.map((h) => ({
              label: timeLabel(h.evaluated_at, tz),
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
            unit="MiB"
            height={180}
            lines={[
              { value: i.expected_value, label: "allowance", tone: "bad" },
              { value: i.expected_value * 0.8, label: "80%", tone: "warn" },
            ]}
            axis={[timeLabel(d.history[0].evaluated_at, tz), "now"]}
            ariaLabel="Daily usage at each check"
          />
        ) : (
          <p className="muted small">No measured usage in the last 24 h.</p>
        )}
        <WhyDetails detail={i.detail} />
      </Section>
    );
  }
  if (i.kind?.startsWith("telemetry_") && i.expected_value) {
    return (
      <Section
        title="Expected vs observed"
        sub={`Minutes since the newest event, at each check · last 24 h · allowed ${i.expected_value} min`}
      >
        {d.history.length ? (
          <Bars
            points={d.history.map((h) => ({
              label: timeLabel(h.evaluated_at, tz),
              value: h.silent_minutes,
              tone:
                h.silent_minutes === null
                  ? undefined
                  : h.silent_minutes > i.expected_value!
                    ? "bad"
                    : "ok",
            }))}
            unit="min"
            height={180}
            lines={[
              {
                value: i.expected_value,
                label: "allowed silence",
                tone: "bad",
              },
            ]}
            axis={[timeLabel(d.history[0].evaluated_at, tz), "now"]}
            ariaLabel="Minutes of silence at each check"
          />
        ) : (
          <p className="muted small">No checks in the last 24 h.</p>
        )}
        <p className="muted small">
          Hatched = the check could not measure (for example Splunk
          unreachable). That is Unknown, not silence.
        </p>
      </Section>
    );
  }
  return (
    <Section title="Evidence" sub="What the check saw">
      <p className="small">{i.explanation}</p>
    </Section>
  );
}

export function IssueWhy() {
  const { id = "" } = useParams();
  const role = useAuth().me?.user.role;
  const canRun = role === "admin" || role === "soc_lead" || role === "engineer";
  const { data, error, reload } = useLoad(
    () => api.get<Data>(`/issues/${id}`),
    [id],
  );
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<unknown>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const i = data.issue;
  const inv = i.investigation;
  const headline = i.explanation.split(/(?<=\.)\s/)[0];
  const rerun = async () => {
    setBusy(true);
    setRunError(null);
    try {
      await api.post(`/issues/${id}/investigate`);
      reload();
    } catch (e) {
      setRunError(e);
    } finally {
      setBusy(false);
    }
  };
  const change = new URLSearchParams({
    issueId: i.id,
    title: i.title,
    ...(i.customer_id ? { customerId: i.customer_id } : {}),
  });
  const timeline: Array<[string, string]> = [
    ["Opened", when(i.opened_at)],
    ...(inv
      ? ([["Investigated", when(inv.ranAt)]] as Array<[string, string]>)
      : []),
    ...(i.notified_at
      ? ([["Sent to Slack", when(i.notified_at)]] as Array<[string, string]>)
      : []),
    ...data.changes.map(
      (c) =>
        [`Change requested (${c.status})`, when(c.requested_at)] as [
          string,
          string,
        ],
    ),
    ...data.events.map(
      (e) =>
        [
          `${e.action.replace("issue.", "")} by ${e.actor_label}`,
          when(e.at),
        ] as [string, string],
    ),
    [
      i.closed_at ? "Resolved" : "Last checked",
      when(i.closed_at ?? i.last_seen_at),
    ],
  ];
  return (
    <>
      <Topbar crumbs={["Issues", "Why?"]} />
      <Section>
        <div className="hero">
          <div className="meta">
            <StateBadge
              value={i.closed_at ? "healthy" : i.condition}
              label={i.closed_at ? "Resolved" : undefined}
            />
            <span>{EVIDENCE[i.evidence] ?? i.evidence}</span>
            <span>·</span>
            <span>{i.customer_name ?? `Shared · ${i.connection_name}`}</span>
            <span>·</span>
            <span>{i.title}</span>
          </div>
          <h1>{headline}</h1>
          {inv && (
            <p>
              <span className="muted">OpsX investigated (read-only): </span>
              {inv.conclusion}
            </p>
          )}
          <ErrorNote error={runError} />
          <div className="row" style={{ gap: 8 }}>
            {canRun && (
              <button className="btn btn-sm" disabled={busy} onClick={rerun}>
                {busy
                  ? "Investigating…"
                  : inv
                    ? "Investigate again"
                    : "Investigate"}
              </button>
            )}
            {canRun && (
              <Link
                className="btn btn-sm btn-primary"
                to={`/changes?${change}`}
              >
                Request a change →
              </Link>
            )}
            {i.customer_id && (
              <Link
                className="btn btn-sm"
                to={`/customers/${i.customer_id}?tab=baseline`}
              >
                Customer baseline
              </Link>
            )}
            {i.connection_id && (
              <Link
                className="btn btn-sm"
                to={`/infrastructure/${i.connection_id}`}
              >
                Server why? CPU · RAM · disk
              </Link>
            )}
          </div>
        </div>
      </Section>
      <div className="split">
        <div className="main-col stack">
          <Evidence d={data} />
          <Section
            title="Auto-investigation"
            sub={
              inv
                ? `Playbook "${inv.title}" · read-only · ran ${when(inv.ranAt)}`
                : "Not investigated yet"
            }
          >
            {inv && inv.steps.length > 0 ? (
              <Steps steps={inv.steps} />
            ) : (
              <p className="muted small">No steps recorded.</p>
            )}
          </Section>
        </div>
        <div className="side-col stack">
          <Section title="Impact">
            <KeyValues
              rows={[
                [
                  "Customer",
                  i.customer_name ?? "Shared — every customer on this server",
                ],
                [
                  "Alerts",
                  !i.customer_id || i.customer_status === "live"
                    ? "On (live)"
                    : `Off (${i.customer_status})`,
                ],
                [
                  "Same cause",
                  data.sameCause
                    ? `${data.sameCause} more open check(s)`
                    : "Only this check",
                ],
                [
                  "Expected",
                  i.expected_value !== null
                    ? `${i.expected_value} ${i.unit}`
                    : "Every feature green",
                ],
              ]}
            />
          </Section>
          <Section title="Timeline">
            <KeyValues rows={timeline} />
          </Section>
          <Section title="Suggested next">
            <p className="small">
              {inv?.conclusion ?? "Run the investigation to get a suggestion."}
            </p>
            <Link className="small" to="/playbooks">
              How the playbooks work →
            </Link>
          </Section>
        </div>
      </div>
    </>
  );
}
