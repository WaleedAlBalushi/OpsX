import { Link } from "react-router-dom";
import { Server } from "lucide-react";
import { api } from "../api";
import { Heading, Panel, Pill, since } from "../console/ui";
import { Topbar, TopbarOff } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { Empty, ErrorNote, Loading, useLoad } from "../ui";
import { INFRA_TABS } from "./Infrastructure";
import { Disclosure } from "../console/ds";
import { TelemetrySiem } from "./Telemetry";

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
}

export function Environments() {
  const { scope, tick } = useScope();
  const { rows } = usePortfolio();
  const { data, error } = useLoad(
    () =>
      api.get<{ environments: Env[] }>(
        `/console/overview${scope ? `?customerId=${scope}` : ""}`,
      ),
    [scope, tick],
  );
  const list = data?.environments ?? [];
  const bad = list.filter((e) => e.health !== "healthy" || !e.reachable).length;
  return (
    <>
      <Topbar
        crumbs={["Splunk Operations", "Environments"]}
        tabs={INFRA_TABS}
      />
      <ErrorNote error={error} />
      <Heading
        title={
          !data
            ? "Environments"
            : bad
              ? `${bad} of ${list.length} environments need attention`
              : `${list.length} environment${list.length === 1 ? "" : "s"} operating normally`
        }
        sub="Each customer's dedicated Splunk, as far as OpsX can read it."
      />
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        <Empty icon={<Server size={22} />} title="No Splunk connected">
          <Link to="/connections">Connect a customer's Splunk</Link> to begin.
        </Empty>
      )}
      {list.length > 0 && (
        <Panel flush>
          <table>
            <thead>
              <tr>
                <th>Environment</th>
                <th>Customer</th>
                <th>Connection</th>
                <th>Splunk health</th>
                <th>Server resources</th>
                <th>Last read</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id}>
                  <td>
                    <Link to={`/infrastructure/${e.id}`}>{e.name}</Link>
                  </td>
                  <td>
                    {e.customerId ? (
                      <Link to={`/customers/${e.customerId}`}>
                        {rows?.find((r) => r.id === e.customerId)?.name ??
                          "Customer"}
                      </Link>
                    ) : (
                      "Shared"
                    )}
                  </td>
                  <td>
                    <Pill
                      state={e.reachable ? "healthy" : "unknown"}
                      label={
                        e.reachable ? "Reachable" : "Integration unavailable"
                      }
                    />
                  </td>
                  <td>
                    <Pill state={e.health} />
                    <div className="small muted">{e.healthNote}</div>
                  </td>
                  <td>
                    <Pill state={e.infrastructure.condition} />
                    <div className="small muted">{e.infrastructure.note}</div>
                  </td>
                  <td className="mono small">{since(e.lastRead)} ago</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {list.length > 0 && (
        <Disclosure
          title="Health detail for each environment"
          note="Features not green, queues, forwarders and recent problems"
        >
          <TopbarOff.Provider value={true}>
            <TelemetrySiem />
          </TopbarOff.Provider>
        </Disclosure>
      )}
    </>
  );
}
