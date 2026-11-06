import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Panel } from "../console/ui";
import { ISSUE_TABS } from "./Situations";

// Issues · What Changed. One timeline to support troubleshooting. Something changing nearby isn't proof it caused
// anything. Owner API: GET /api/console/changed.

interface Changed {
  hours: number;
  limit: number;
  awsConnected: boolean;
  rows: Array<{
    at: string;
    source: string;
    what: string;
    detail: string | null;
    customer: string | null;
    to: string | null;
  }>;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function WhatChanged() {
  const { scope, hours } = useScope();
  const { data, error } = useLoad(
    () => api.get<Changed>(`/console/changed?hours=${hours}${scope ? `&customerId=${scope}` : ""}`),
    [scope, hours],
  );
  const [source, setSource] = useState("");
  const sources = [...new Set(data?.rows.map((r) => r.source) ?? [])].sort();
  const rows = (data?.rows ?? []).filter((r) => !source || r.source === source);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  return (
    <>
      <Topbar crumbs={["Issues & Investigations", "What Changed"]} tabs={ISSUE_TABS} />
      <Heading
        title="What changed?"
        sub={`Monitoring, Splunk and OpsX events, last ${span}. A change at the same time isn't proof it caused a problem.`}
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <Panel
          title={`${rows.length} events`}
          sub={
            data.awsConnected
              ? undefined
              : "AWS changes aren't included because no AWS account is connected."
          }
          actions={
            <select aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">All sources</option>
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          }
          flush
        >
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Source</th>
                <th>What</th>
                <th>Detail</th>
                <th>Customer</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td style={{ whiteSpace: "nowrap" }}>{when(r.at)}</td>
                  <td>{r.source}</td>
                  <td>{r.to ? <Link to={r.to}>{r.what}</Link> : r.what}</td>
                  <td style={{ overflowWrap: "anywhere" }}>{r.detail ?? "—"}</td>
                  <td>{r.customer ?? "—"}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted small">
                    Nothing recorded in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}
