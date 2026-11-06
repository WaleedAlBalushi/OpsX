import { useState } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, AlertTriangle } from "lucide-react";
import { api, when } from "../api";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { Progress, Section, Segmented, StateBadge, Topbar } from "../kit";
import { ago } from "./Baseline";
import type { InvestigationData } from "./Investigation";
import { ISSUE_TABS } from "./Situations";
import { firstSentence, readResult } from "../facts";
import { WhyDetails } from "./Why";

// Issues · Action queue. Primary question: "What needs me now?" — everything else stays quiet.
// Owner API: GET /api/issues. Details on /issues/:id (Why?).

export interface Issue {
  id: string;
  title: string;
  condition: string;
  evidence: string;
  explanation: string;
  detail: Parameters<typeof WhyDetails>[0]["detail"];
  investigation: InvestigationData | null;
  healthy_streak: number;
  recovery_needed: number;
  acknowledged_at: string | null;
  opened_at: string;
  last_seen_at: string;
  closed_at: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_status: string | null;
  connection_name: string | null;
  check_stale: boolean;
  kind: string | null;
  subject: string | null;
  expected_value: number | null;
  late_minutes: number | null;
  situation_id: string | null;
}
interface Data {
  open: Issue[];
  closed: Issue[];
  watching: { checks: number; health: number };
}
interface Recent {
  recent: Array<{
    id: string;
    title: string;
    playbook: string;
    conclusion: string;
    ran_at: string;
    customer_id: string | null;
  }>;
  playbooks: Record<string, { title: string }>;
}

// Checks with the same customer, condition and explanation share one cause: one row. Missing log types of one host
// are one row too (each keeps its own Why? page).
function group(list: Issue[]): Issue[][] {
  const groups = new Map<string, Issue[]>();
  for (const i of list) {
    const key =
      i.kind === "telemetry_logtype" && i.subject
        ? `${i.customer_id}|${i.condition}|logtype|${i.subject.slice(0, i.subject.indexOf("|"))}`
        : `${i.customer_id}|${i.condition}|${i.explanation}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()];
}

type Filter = "action" | "verify" | "recovering" | "all";
const filterOf = (i: Issue): Filter =>
  i.healthy_streak > 0
    ? "recovering"
    : i.condition === "unknown"
      ? "verify"
      : "action";
const who = (i: Issue) =>
  i.customer_name ?? `Shared · ${i.connection_name ?? "server"}`;
const ref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;
const age = (iso: string) => {
  const m = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
  );
  return m < 60
    ? `${m} min`
    : m < 2880
      ? `${Math.round(m / 60)} h`
      : `${Math.round(m / 1440)} d`;
};

function Row({ g }: { g: Issue[] }) {
  const i = g[0];
  const recovering = i.healthy_streak > 0;
  return (
    <div className="qline">
      <span className="qstate">
        {recovering ? (
          <StateBadge value="healthy" label="Recovering" />
        ) : (
          <StateBadge value={i.condition} />
        )}
      </span>
      <span className="what">
        <span className="t">
          {g.length > 1 && i.kind === "telemetry_logtype"
            ? `${i.subject?.slice(i.subject.indexOf("/") + 1, i.subject.indexOf("|"))}: ${g.length} log types missing — ${who(i)}`
            : g.length > 1
              ? `${g.length} checks with one cause — ${who(i)}`
              : readResult({
                  kind: i.kind,
                  condition: i.condition,
                  evidence: i.evidence,
                  detail: i.detail as Record<string, unknown>,
                  value: i.expected_value,
                  late_minutes: i.late_minutes,
                  explanation: i.explanation,
                }).verdict}
        </span>
        <span className="small muted">
          {recovering
            ? `${i.title} · ${who(i)} · waiting for ${i.recovery_needed - i.healthy_streak} more fresh check${i.recovery_needed - i.healthy_streak > 1 ? "s" : ""}`
            : `${g.length > 1 ? "" : `${i.title} · `}${who(i)}${g.length > 1 ? ` · situation ${ref(i.id)}` : ""}${i.acknowledged_at ? " · acknowledged" : ""}${
                i.customer_status && i.customer_status !== "live"
                  ? ` · ${i.customer_status}, no alerts`
                  : ""
              }`}
        </span>
      </span>
      <span className="mono small" title={when(i.opened_at)}>
        {age(i.opened_at)}
      </span>
      <span className="small muted qinv">
        {i.investigation ? "✓ investigated" : "◐ not investigated"}
      </span>
      <Link className="why-link" to={`/issues/${i.id}`}>
        Why? →
      </Link>
    </div>
  );
}

export function Issues() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Data>("/issues"));
  const error = all.error;
  const data = all.data && {
    ...all.data,
    open: all.data.open.filter((i) => inScope(i.customer_id)),
    closed: all.data.closed.filter((i) => inScope(i.customer_id)),
  };
  const allRuns = useLoad(() => api.get<Recent>("/playbooks"));
  const runs = {
    ...allRuns,
    data: allRuns.data && {
      ...allRuns.data,
      recent: allRuns.data.recent.filter((r) => inScope(r.customer_id)),
    },
  };
  const [filter, setFilter] = useState<Filter>("action");
  const watching = data ? data.watching.checks + data.watching.health : 0;
  const groups = data ? group(data.open) : [];
  const count = (f: Filter) =>
    f === "all"
      ? groups.length
      : groups.filter((g) => filterOf(g[0]) === f).length;
  const shown = groups.filter(
    (g) => filter === "all" || filterOf(g[0]) === filter,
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
              options={[
                {
                  key: "action",
                  label: "Needs action",
                  count: count("action"),
                },
                {
                  key: "verify",
                  label: "Can't verify",
                  count: count("verify"),
                },
                {
                  key: "recovering",
                  label: "Recovering",
                  count: count("recovering"),
                },
                { key: "all", label: "All", count: count("all") },
              ]}
            />
            <span className="muted small">
              Auto-investigation runs on every new finding
            </span>
          </div>
          <div className="split">
            <Section
              className="main-col"
              style={{ padding: 0, gap: 0, alignSelf: "flex-start" }}
            >
              {shown.length === 0 ? (
                <div style={{ padding: 20 }}>
                  <Empty
                    icon={
                      watching ? (
                        <CircleCheck size={22} />
                      ) : (
                        <AlertTriangle size={22} />
                      )
                    }
                    title={
                      !watching
                        ? "Nothing is being checked"
                        : filter === "action"
                          ? "Nothing needs you"
                          : filter === "verify"
                            ? "Everything can be verified"
                            : filter === "recovering"
                              ? "Nothing is recovering"
                              : "No open issues"
                    }
                  >
                    {watching
                      ? `${data.watching.checks} checks and ${data.watching.health} Splunk health reports are current.`
                      : "No checks ran in the last 15 minutes, so an empty list proves nothing."}
                  </Empty>
                </div>
              ) : (
                shown.map((g) => <Row key={g[0].id} g={g} />)
              )}
            </Section>
            <Section
              className="side-col"
              title="Auto-investigation"
              sub="Read-only playbooks started by OpsX"
              style={{ alignSelf: "flex-start" }}
            >
              {runs.data?.recent.length === 0 && (
                <p className="muted small">
                  None yet — one runs when an issue opens.
                </p>
              )}
              {runs.data?.recent.slice(0, 4).map((r) => {
                const inv = data.open
                  .concat(data.closed)
                  .find((i) => i.id === r.id)?.investigation;
                const steps = inv?.steps ?? [];
                const done = steps.filter((s) => s.state !== "skip").length;
                return (
                  <Link
                    key={r.id}
                    to={`/issues/${r.id}`}
                    className="stack"
                    style={{ gap: 4, textDecoration: "none" }}
                  >
                    <span
                      className="row"
                      style={{ justifyContent: "space-between", gap: 8 }}
                    >
                      <span style={{ fontWeight: 500 }}>
                        {runs.data!.playbooks[r.playbook]?.title ?? r.playbook}
                      </span>
                      <span className="mono small">
                        {done} / {steps.length || done} steps
                      </span>
                    </span>
                    <Progress
                      percent={steps.length ? (done / steps.length) * 100 : 100}
                      tone="ok"
                    />
                    <small className="muted">
                      Result: {firstSentence(r.conclusion)}
                    </small>
                  </Link>
                );
              })}
              <Link className="small" to="/playbooks">
                All playbooks →
              </Link>
            </Section>
          </div>
          {data.closed.length > 0 && (
            <details className="card">
              <summary>
                <strong>
                  Verified recoveries · last 24 h ({data.closed.length})
                </strong>{" "}
                <span className="muted small">
                  — closed only after 3 Healthy checks in a row
                </span>
              </summary>
              <div style={{ marginTop: 12 }}>
                {data.closed.map((i) => (
                  <div key={i.id} className="qline">
                    <span className="qstate">
                      <StateBadge value="healthy" label="Verified" />
                    </span>
                    <span className="what">
                      <span className="t">{i.title}</span>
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
                    <span className="mono small">{ago(i.closed_at)}</span>
                    <span />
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
