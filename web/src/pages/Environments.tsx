import { Link, useNavigate } from "react-router-dom";
import { Server } from "lucide-react";
import { api } from "../api";
import { Heading, Pill, since } from "../console/ui";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { Empty, ErrorNote, Loading, useLoad } from "../ui";
import { INFRA_TABS } from "./Infrastructure";
import { DataTable } from "../console/ds";
import { healthMeaning } from "../meaning";
import { useState } from "react";

// Splunk Operations · Environments. Primary question: "Is each customer's Splunk reachable and working?"
// Lost access is "Integration unavailable", never "Splunk down": OpsX can only say what it can read.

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
    disk: { mount: string; freeMb: number | null; usedPercent: number | null } | null;
  } | null;
}

const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 10) / 10}%`);
const rank = (e: Env) => (!e.reachable ? 1 : e.health === "broken" ? 0 : e.health === "degraded" ? 2 : e.infrastructure.condition !== "healthy" ? 3 : 4);

// The one sentence that says what this environment's state means.
function meaningOf(e: Env): string {
  if (!e.reachable) return "OpsX can't read this Splunk right now. Its state is unknown, which isn't the same as down.";
  if (e.health === "healthy" && e.infrastructure.condition === "healthy") return "Splunk reports healthy, and server resources are within limits.";
  if (e.health !== "healthy" && e.healthNote) return `${healthMeaning(e.healthNote)}. No effect on data arriving has been shown.`;
  if (e.infrastructure.condition !== "healthy") return e.infrastructure.note;
  return "Splunk reports a health warning.";
}

export function Environments({ embedded }: { embedded?: boolean } = {}) {
  const { scope, tick } = useScope();
  const { rows } = usePortfolio();
  const { data, error } = useLoad(
    () => api.get<{ environments: Env[] }>(`/console/overview${scope ? `?customerId=${scope}` : ""}`),
    [scope, tick],
  );
  const navigate = useNavigate();
  const list = [...(data?.environments ?? [])].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const [mode, setMode] = useState<"cards" | "table" | null>(null);
  const shown = mode ?? (list.length > 12 ? "table" : "cards");
  const bad = list.filter((e) => rank(e) < 4).length;
  const customer = (e: Env) => (e.customerId ? (rows?.find((r) => r.id === e.customerId)?.name ?? "Customer") : "Shared");
  return (
    <>
      <Topbar crumbs={["Splunk Operations", "Environments"]} tabs={INFRA_TABS} />
      <ErrorNote error={error} />
      {embedded && <h2 className="ds-embed-title">Splunk environments</h2>}
      {!embedded && <Heading
        title={!data ? "Environments" : bad ? `${bad} of ${list.length} environments need attention` : `${list.length} environment${list.length === 1 ? "" : "s"} operating normally`}
        sub="Each customer's dedicated Splunk, as far as OpsX can read it. Select one for performance and diagnostics."
        actions={
          list.length > 0 && (
            <span className="ds-quick" role="group" aria-label="Layout">
              {(["cards", "table"] as const).map((m) => (
                <button key={m} type="button" className={shown === m ? "on" : undefined} aria-pressed={shown === m} onClick={() => setMode(m)}>
                  {m === "cards" ? "Cards" : "Table"}
                </button>
              ))}
            </span>
          )
        }
      />}
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        <Empty icon={<Server size={22} />} title="No Splunk connected">
          <Link to="/connections">Connect a customer's Splunk</Link> to begin.
        </Empty>
      )}
      {list.length > 0 && shown === "cards" && (
        <div className="ds-envs">
          {list.map((e) => (
            <button key={e.id} type="button" className="ds-env" onClick={() => navigate(`/infrastructure/${e.id}`)}>
              <h3>{e.name}</h3>
              <span className="ds-env-meaning">{meaningOf(e)}</span>
              <dl>
                <dt>Customer</dt>
                <dd>{customer(e)}</dd>
                <dt>Connection</dt>
                <dd><Pill state={e.reachable ? "healthy" : "unknown"} label={e.reachable ? "Reachable" : "Integration unavailable"} /></dd>
                <dt>Splunk health</dt>
                <dd><Pill state={e.health} /></dd>
                <dt>Resources</dt>
                <dd>
                  {e.resources
                    ? `CPU ${pct(e.resources.cpuPercent)} · Memory ${pct(e.resources.memPercent)} · Disk ${pct(e.resources.disk?.usedPercent)}`
                    : "No fresh reading"}
                </dd>
                <dt>Last read</dt>
                <dd>{e.lastRead ? `${since(e.lastRead)} ago` : "Never"}</dd>
              </dl>
            </button>
          ))}
        </div>
      )}
      {list.length > 0 && shown === "table" && (
        <DataTable
          rows={list}
          rowKey={(e) => e.id}
          onRow={(e) => navigate(`/infrastructure/${e.id}`)}
          rowLabel={(e) => e.name}
          search={(e) => `${e.name} ${customer(e)}`}
          searchLabel="Search environment or customer"
          columns={[
            { key: "name", head: "Environment", sort: (e) => e.name, cell: (e) => e.name },
            { key: "customer", head: "Customer", sort: customer, cell: customer },
            { key: "conn", head: "Connection", sort: (e) => Number(e.reachable), cell: (e) => <Pill state={e.reachable ? "healthy" : "unknown"} label={e.reachable ? "Reachable" : "Unavailable"} /> },
            { key: "health", head: "Splunk health", sort: rank, cell: (e) => <Pill state={e.health} /> },
            { key: "cpu", head: "CPU", align: "right", sort: (e) => e.resources?.cpuPercent ?? -1, cell: (e) => pct(e.resources?.cpuPercent) },
            { key: "mem", head: "Memory", align: "right", sort: (e) => e.resources?.memPercent ?? -1, cell: (e) => pct(e.resources?.memPercent) },
            { key: "disk", head: "Disk used", align: "right", sort: (e) => e.resources?.disk?.usedPercent ?? -1, cell: (e) => pct(e.resources?.disk?.usedPercent) },
            { key: "read", head: "Last read", sort: (e) => e.lastRead ?? "", cell: (e) => (e.lastRead ? `${since(e.lastRead)} ago` : "Never") },
          ]}
        />
      )}
    </>
  );
}
