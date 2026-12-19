import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable, Disclosure, EmptyState, useView } from "../console/ds";
import { Card, Tag } from "../console/deck";
import { AwsChangesView } from "./AwsChanges";
import { typeLabel, type AccountLite } from "./AwsDiscovery";
import "./aws.css";
import { Explain } from "../app/explain";

// Activity & Investigations: the change timeline, OpsX issues with the AWS evidence near them, and what's different
// since a time. Owner APIs: /api/aws/changes, /api/aws/correlations, /api/aws/compare. AWS facts and OpsX
// correlation are labelled apart; correlation is relationship and time proximity, never a claimed cause.

interface Corr {
  items: Array<{
    issue: {
      id: string;
      title: string;
      condition: string;
      customer: string | null;
      openedAt: string;
      closedAt: string | null;
    };
    connection: { id: string; name: string; kind: string };
    instance: { row: string; id: string; name: string; region: string };
    matched: string;
    scope: number;
    evidence: Array<{
      at: string;
      kind: string;
      title: string;
      detail: string;
      source: string;
      resource: {
        row: string | null;
        type: string;
        id: string;
        name: string;
      } | null;
      minutesFromIssue: number | null;
    }>;
    verdict: string;
  }>;
  window: { beforeMinutes: number; afterMinutes: number };
}
interface Cmp {
  hours: number;
  since: string;
  historyFrom: string | null;
  added: Array<Row>;
  removed: Array<Row>;
  modified: Array<Row & { allFields: string[]; first: unknown; last: unknown }>;
}
interface Row {
  type: string;
  resource_id: string;
  name: string | null;
  kind: string;
  at: string;
  region: string;
  row_id: string | null;
  changes: number;
}

// Its own address key (?sub=): inside AWS › Explore, ?view= already picks the Explore view, and sharing it sent
// every click here back to the inventory (26 Nov).
const ACT_VIEWS = [
  ["timeline", "Timeline"],
  ["investigations", "Alarms ↔ AWS evidence"],
  ["compare", "What's different since"],
] as const;

export function ActivityWorkspace({ accounts }: { accounts: AccountLite[] }) {
  const [view, setView] = useView(ACT_VIEWS.map(([k]) => k), "sub");
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  return (
    <>
      {/* A small segmented switch, not a third row of tabs under the AWS tabs and the Explore views. */}
      <div role="group" aria-label="Changes view" className="flex h-8 w-fit rounded-md border p-0.5">
        {ACT_VIEWS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={view === k}
            onClick={() => setView(k)}
            className={`rounded px-2.5 text-xs transition-colors ${view === k ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            {l}
          </button>
        ))}
      </div>
      {view !== "timeline" && accounts.length > 1 && (
        <div className="aws-filters">
          <select
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            aria-label="Account"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {view === "timeline" ? (
        <AwsChangesView accounts={accounts} />
      ) : view === "investigations" ? (
        <Investigations account={account} />
      ) : (
        <Compare account={account} />
      )}
    </>
  );
}

const KIND: Record<string, [string, "bad" | "warn" | "info" | "unk"]> = {
  change: ["Config change", "info"],
  api_call: ["API call", "info"],
  alarm: ["Alarm", "bad"],
  status: ["Status check", "bad"],
  health: ["AWS Health", "warn"],
};
const rel = (m: number | null) =>
  m === null
    ? "now"
    : m === 0
      ? "at the same minute"
      : m < 0
        ? `${-m} min before`
        : `${m} min after`;

function Investigations({ account }: { account: string }) {
  const d = useLoad(
    () => api.get<Corr>(`/aws/correlations?accountId=${account}`),
    [account],
  );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return <Loading />;
  const x = d.data;
  if (!x.items.length)
    return (
      <EmptyState title="No OpsX alarm on an AWS instance">
        No open alarm (or alarm from the last 7 days) is on a Splunk or server
        connection whose host is an EC2 instance OpsX read. Connections are
        matched by private IP or instance ID.
      </EmptyState>
    );
  return (
    <div className="dk-page">
      <p className="dk-note"><Explain>{`For each OpsX alarm on a connection that points at an EC2 instance: AWS changes, API calls, alarms, status checks and AWS Health events on that instance and what it depends on (volumes, subnet, security groups…), from ${x.window.beforeMinutes} minutes before the alarm opened to ${x.window.afterMinutes} after. Time and relationship proximity only.`}</Explain></p>
      {x.items.map((i) => (
        <Card
          key={i.issue.id}
          title={
            <>
              <Link to={`/issues/${i.issue.id}`}>{i.issue.title}</Link>
            </>
          }
          tag={
            <Tag
              tone={
                i.issue.condition === "broken"
                  ? "bad"
                  : i.issue.condition === "degraded"
                    ? "warn"
                    : "unk"
              }
            >
              {i.issue.closedAt ? "closed" : i.issue.condition}
            </Tag>
          }
          tone={
            i.evidence.some((e) => e.kind === "alarm" || e.kind === "status")
              ? "warn"
              : undefined
          }
          wide
        >
          <p className="dk-note">
            Opened {new Date(i.issue.openedAt).toLocaleString()} (
            {sinceAgo(i.issue.openedAt)}) · {i.connection.name}
            {i.issue.customer ? ` · ${i.issue.customer}` : ""} →{" "}
            <Link to={`/aws/resource/${i.instance.row}`}>
              {i.instance.name}
            </Link>{" "}
            ({i.instance.region}) ·{" "}
            <span className="aws-src aws-src-opsx" title={i.matched}>
              OpsX match
            </span>
          </p>
          <p>
            <b>{i.verdict}</b>
          </p>
          {i.evidence.length > 0 && (
            <ul className="dk-lines aws-timeline">
              {i.evidence.map((e, k) => (
                <li key={k}>
                  <Tag tone={KIND[e.kind]?.[1] ?? "info"}>
                    {KIND[e.kind]?.[0] ?? e.kind}
                  </Tag>
                  <span>
                    <b>{e.title}</b>
                    {e.resource && (
                      <>
                        {" · "}
                        {e.resource.row ? (
                          <Link to={`/aws/resource/${e.resource.row}`}>
                            {e.resource.name}
                          </Link>
                        ) : (
                          e.resource.name
                        )}{" "}
                        <span className="dk-note">
                          {typeLabel(e.resource.type)}
                        </span>
                      </>
                    )}
                    <span className="dk-note" style={{ display: "block" }}>
                      {e.detail ? `${e.detail} · ` : ""}
                      <span className="aws-src aws-src-aws">{e.source}</span>
                    </span>
                  </span>
                  <span>
                    {new Date(e.at).toLocaleTimeString()} ·{" "}
                    {rel(e.minutesFromIssue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}

function Compare({ account }: { account: string }) {
  const [hours, setHours] = useState(168);
  const d = useLoad(
    () => api.get<Cmp>(`/aws/compare?accountId=${account}&hours=${hours}`),
    [account, hours],
  );
  const link = (r: Row) =>
    r.row_id ? (
      <Link to={`/aws/resource/${r.row_id}`}>{r.name || r.resource_id}</Link>
    ) : (
      <span>{r.name || r.resource_id}</span>
    );
  const table = (rows: Row[], extra?: (r: Row) => React.ReactNode) => (
    <DataTable
      rows={rows}
      rowKey={(r) => `${r.region}${r.type}${r.resource_id}`}
      pageSize={20}
      columns={[
        {
          key: "r",
          head: "Resource",
          cell: (r) => link(r),
          sort: (r) => r.name ?? r.resource_id,
        },
        {
          key: "t",
          head: "Type",
          cell: (r) => typeLabel(r.type),
          sort: (r) => r.type,
        },
        { key: "g", head: "Region", cell: (r) => r.region },
        {
          key: "a",
          head: "Last change",
          cell: (r) => new Date(r.at).toLocaleString(),
          sort: (r) => r.at,
        },
        ...(extra ? [{ key: "x", head: "What changed", cell: extra }] : []),
      ]}
    />
  );
  return (
    <div className="dk-page">
      <span className="dk-toggle" role="group" aria-label="Compare with">
        {[24, 168, 720, 2160].map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={hours === h}
            onClick={() => setHours(h)}
          >
            {h === 24
              ? "1 day ago"
              : h === 168
                ? "7 days ago"
                : h === 720
                  ? "30 days ago"
                  : "90 days ago"}
          </button>
        ))}
      </span>
      <ErrorNote error={d.error} />
      {!d.data && !d.error && <Loading />}
      {d.data && (
        <>
          <p className="dk-note">
            The account now compared with{" "}
            {new Date(d.data.since).toLocaleString()}, from the changes OpsX
            observed between its AWS reads.
            {d.data.historyFrom &&
            Date.parse(d.data.historyFrom) > Date.parse(d.data.since)
              ? ` OpsX's history starts ${new Date(d.data.historyFrom).toLocaleString()} (its first read), so earlier differences aren't known.`
              : ""}{" "}
            <Link to="/aws/topology">Open the diagram</Link> to see the current
            architecture.
          </p>
          <div className="dk-tiles">
            <span className="dk-tile">
              Added<b>{d.data.added.length}</b>
              <span>did not exist then</span>
            </span>
            <span className="dk-tile">
              Removed<b>{d.data.removed.length}</b>
              <span>existed then, gone now</span>
            </span>
            <span className="dk-tile">
              Modified<b>{d.data.modified.length}</b>
              <span>configuration differs</span>
            </span>
          </div>
          {d.data.added.length +
            d.data.removed.length +
            d.data.modified.length ===
          0 ? (
            <EmptyState title="No difference observed">
              Nothing OpsX reads changed in this window.
            </EmptyState>
          ) : (
            <>
              {d.data.added.length > 0 && (
                <Card title="Added" wide>
                  {table(d.data.added)}
                </Card>
              )}
              {d.data.removed.length > 0 && (
                <Card title="Removed" wide>
                  {table(d.data.removed)}
                </Card>
              )}
              {d.data.modified.length > 0 && (
                <Card title="Modified" wide>
                  {table(d.data.modified, (r) => {
                    const m = r as Cmp["modified"][number];
                    return (
                      <>
                        {m.allFields.slice(0, 6).join(", ")}{" "}
                        <span className="dk-note">
                          ({m.changes} change{m.changes === 1 ? "" : "s"})
                        </span>
                        <Disclosure
                          title="Then and now"
                          note="as read from AWS"
                        >
                          <pre className="aws-pre">
                            {JSON.stringify(
                              { then: m.first, now: m.last },
                              null,
                              2,
                            )}
                          </pre>
                        </Disclosure>
                      </>
                    );
                  })}
                </Card>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
