import { useState } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, AlertTriangle } from "lucide-react";
import { api, when } from "../api";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Section, Segmented, StateBadge, Topbar } from "../kit";
import { ago } from "./Baseline";
import { ISSUE_TABS } from "./Situations";
import type { InvestigationData } from "./Investigation";
import { WhyDetails } from "./Why";

// Issues · Action queue. Primary question: "What needs me now, and why?"
// Owner API: GET /api/issues. Details on /issues/:id (Why?).

export interface Issue {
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
  customer_id: string | null;
  customer_name: string | null;
  customer_status: string | null;
  connection_name: string | null;
  check_stale: boolean;
}
interface Data {
  open: Issue[];
  closed: Issue[];
  watching: { checks: number; health: number };
}
interface Runs {
  playbooks: Record<string, { title: string }>;
  runs: Array<{ playbook: string; open: number; last_run: string | null }>;
}

// Issues with the same customer, condition and explanation share one cause: one row.
function group(list: Issue[]): Issue[][] {
  const groups = new Map<string, Issue[]>();
  for (const i of list) {
    const key = `${i.customer_id}|${i.condition}|${i.explanation}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()];
}

const who = (i: Issue) =>
  i.customer_name ?? `Shared · ${i.connection_name ?? "server"}`;

function Row({ g }: { g: Issue[] }) {
  const i = g[0];
  return (
    <div className="qrow">
      <StateBadge value={i.condition} />
      <span className="what">
        <span style={{ fontWeight: 600 }}>
          {g.length > 1 ? `${g.length} checks · one cause` : i.title}
        </span>
        <span className="small muted">
          {who(i)}
          {i.customer_status &&
            i.customer_status !== "live" &&
            ` · ${i.customer_status}, no alerts`}{" "}
          ·{" "}
          {i.explanation.length > 140
            ? `${i.explanation.slice(0, 140)}…`
            : i.explanation}
        </span>
        {i.investigation && (
          <span className="small">
            <strong>OpsX:</strong>{" "}
            {i.investigation.conclusion.length > 160
              ? `${i.investigation.conclusion.slice(0, 160)}…`
              : i.investigation.conclusion}
          </span>
        )}
        {i.check_stale && (
          <span className="small tone-warn">
            Checks are not running — may be out of date.
          </span>
        )}
      </span>
      <span className="small muted" title={when(i.opened_at)}>
        {ago(i.opened_at)}
      </span>
      <Link className="why-link" to={`/issues/${i.id}`}>
        Why? →
      </Link>
    </div>
  );
}

type Filter = "all" | "broken" | "degraded" | "unknown";

export function Issues() {
  const { data, error } = useLoad(() => api.get<Data>("/issues"));
  const runs = useLoad(() => api.get<Runs>("/playbooks"));
  const [filter, setFilter] = useState<Filter>("all");
  const watching = data ? data.watching.checks + data.watching.health : 0;
  const groups = data ? group(data.open) : [];
  const count = (c: Filter) =>
    c === "all"
      ? groups.length
      : groups.filter((g) => g[0].condition === c).length;
  const shown = groups.filter(
    (g) => filter === "all" || g[0].condition === filter,
  );
  return (
    <>
      <Topbar crumbs={["Issues", "Action queue"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Action Queue"
        sub="Only what needs you. Everything else is quiet."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div
            className="row"
            style={{ justifyContent: "space-between", alignItems: "center" }}
          >
            <Segmented
              label="Filter issues"
              value={filter}
              onChange={setFilter}
              options={(
                ["all", "broken", "degraded", "unknown"] as Filter[]
              ).map((k) => ({
                key: k,
                label:
                  k === "all" ? "All" : k.charAt(0).toUpperCase() + k.slice(1),
                count: count(k),
              }))}
            />
            <span className="muted small">
              Auto-investigation runs on every new issue
            </span>
          </div>
          <div className="split">
            <Section className="main-col">
              {shown.length === 0 ? (
                <Empty
                  icon={
                    watching ? (
                      <CircleCheck size={22} />
                    ) : (
                      <AlertTriangle size={22} />
                    )
                  }
                  title={
                    watching ? "Nothing needs you" : "Nothing is being checked"
                  }
                >
                  {watching
                    ? `${data.watching.checks} checks and ${data.watching.health} Splunk health reports are current${filter === "all" ? " and all Healthy" : ""}.`
                    : "No checks ran in the last 15 minutes, so an empty list proves nothing."}
                </Empty>
              ) : (
                shown.map((g) => <Row key={g[0].id} g={g} />)
              )}
            </Section>
            <Section
              className="side-col"
              title="Auto-investigation"
              sub="Read-only playbooks started by OpsX"
              actions={
                <Link className="small muted" to="/playbooks">
                  All playbooks →
                </Link>
              }
            >
              {runs.data &&
                Object.entries(runs.data.playbooks).map(([id, p]) => {
                  const r = runs.data!.runs.find((x) => x.playbook === id);
                  return (
                    <div key={id} className="stack" style={{ gap: 2 }}>
                      <span
                        className="row"
                        style={{ justifyContent: "space-between", gap: 8 }}
                      >
                        <span style={{ fontWeight: 500 }}>{p.title}</span>
                        <span
                          className={
                            r?.open ? "tone-warn small" : "muted small"
                          }
                        >
                          {r?.open ?? 0} open
                        </span>
                      </span>
                      <small className="muted">
                        {r?.last_run
                          ? `last ran ${ago(r.last_run)}`
                          : "not run yet"}
                      </small>
                    </div>
                  );
                })}
            </Section>
          </div>
          {data.closed.length > 0 && (
            <details className="card">
              <summary>
                <strong>
                  Resolved in the last 24 h ({data.closed.length})
                </strong>
              </summary>
              <div className="stack" style={{ marginTop: 12, gap: 8 }}>
                {data.closed.map((i) => (
                  <div key={i.id} className="qrow">
                    <StateBadge value="healthy" label="Resolved" />
                    <span className="what">
                      <span style={{ fontWeight: 500 }}>{i.title}</span>
                      <span className="small muted">
                        {who(i)} · was {i.condition} for{" "}
                        {Math.max(
                          1,
                          Math.round(
                            (new Date(i.closed_at!).getTime() -
                              new Date(i.opened_at).getTime()) /
                              60_000,
                          ),
                        )}{" "}
                        min
                      </span>
                    </span>
                    <span className="small muted">{ago(i.closed_at)}</span>
                    <Link className="why-link" to={`/issues/${i.id}`}>
                      Details
                    </Link>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </>
  );
}
