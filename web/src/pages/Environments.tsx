import { Link, useNavigate } from "react-router-dom";
import { Server } from "lucide-react";
import { api } from "../api";
import { Heading, Pill, since, sinceAgo } from "../console/ui";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { Empty, ErrorNote, Loading, useLoad } from "../ui";
import {
  Card,
  Go,
  Meter,
  MiniBars,
  Tag,
  toneOfCondition,
  type DeckTone,
} from "../console/deck";
import { INFRA_TABS } from "./Infrastructure";
import { DataTable, EmptyState, Skeleton } from "../console/ds";
import { healthMeaning } from "../meaning";
import { useState } from "react";

// Splunk Operations · Environments. Primary question: "Is each customer's Splunk reachable and working?"
// Lost access is "Integration unavailable", never "Splunk down": OpsX can only say what it can read.

export interface Env {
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
    disk: {
      mount: string;
      freeMb: number | null;
      usedPercent: number | null;
    } | null;
  } | null;
}

const pct = (v: number | null | undefined) =>
  v == null ? "—" : `${Math.round(v * 10) / 10}%`;
const rank = (e: Env) =>
  !e.reachable
    ? 1
    : e.health === "broken"
      ? 0
      : e.health === "degraded"
        ? 2
        : e.infrastructure.condition !== "healthy"
          ? 3
          : 4;

// The one sentence that says what this environment's state means.
function meaningOf(e: Env): string {
  if (!e.reachable)
    return "OpsX can't read this Splunk right now. Its state is unknown, which isn't the same as down.";
  if (e.health === "healthy" && e.infrastructure.condition === "healthy")
    return "Splunk reports healthy, and server resources are within limits.";
  if (e.health !== "healthy" && e.healthNote)
    return `${healthMeaning(e.healthNote)}. No effect on data arriving has been shown.`;
  if (e.infrastructure.condition !== "healthy") return e.infrastructure.note;
  return "Splunk reports a health warning.";
}

export function Environments({ embedded }: { embedded?: boolean } = {}) {
  const { scope, tick } = useScope();
  const { rows } = usePortfolio();
  const { data, error } = useLoad(
    () =>
      api.get<{ environments: Env[] }>(
        `/console/overview${scope ? `?customerId=${scope}` : ""}`,
      ),
    [scope, tick],
  );
  const navigate = useNavigate();
  const list = [...(data?.environments ?? [])].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
  const [mode, setMode] = useState<"cards" | "table" | null>(null);
  const [filter, setFilter] = useState<"all" | "attention" | "unreachable">(
    "all",
  );
  const [text, setText] = useState("");
  const infra = useLoad(() => api.get<InfraRow[]>("/infrastructure"), [tick]);
  const sched = useLoad(
    () => api.get<Sched>("/telemetry/scheduled-searches"),
    [tick],
  );
  const shown = mode ?? (list.length > 12 ? "table" : "cards");
  const bad = list.filter((e) => rank(e) < 4).length;
  const customer = (e: Env) =>
    e.customerId
      ? (rows?.find((r) => r.id === e.customerId)?.name ?? "Customer")
      : "Shared";
  return (
    <>
      <Topbar
        crumbs={["Splunk Operations", "Environments"]}
        tabs={INFRA_TABS}
      />
      <ErrorNote error={error} />
      {embedded && <h2 className="ds-embed-title">Splunk environments</h2>}
      {!embedded && (
        <Heading
          title={
            !data
              ? "Environments"
              : bad
                ? `${bad} of ${list.length} environments need attention`
                : `${list.length} environment${list.length === 1 ? "" : "s"} operating normally`
          }
          sub="Each customer's dedicated Splunk, as far as OpsX can read it. Select one for performance and diagnostics."
          actions={
            list.length > 0 && (
              <span className="ds-quick" role="group" aria-label="Layout">
                {(["cards", "table"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={shown === m ? "on" : undefined}
                    aria-pressed={shown === m}
                    onClick={() => setMode(m)}
                  >
                    {m === "cards" ? "Cards" : "Table"}
                  </button>
                ))}
              </span>
            )
          }
        />
      )}
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        <Empty icon={<Server size={22} />} title="No Splunk connected">
          <Link to="/connections">Connect a customer's Splunk</Link> to begin.
        </Empty>
      )}
      {list.length > 0 && shown === "cards" && (
        <>
          <div className="dk-head dk-tools">
            <span className="dk-chips" role="group" aria-label="Filter">
              {(["all", "attention", "unreachable"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className="dk-chip"
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                >
                  {k === "all"
                    ? `All ${list.length}`
                    : k === "attention"
                      ? `Needs attention ${bad}`
                      : `Unreachable ${list.filter((e) => !e.reachable).length}`}
                </button>
              ))}
            </span>
            <input
              className="dk-find"
              aria-label="Find an environment"
              placeholder="Find an environment or customer…"
              value={text}
              onChange={(ev) => setText(ev.target.value)}
            />
          </div>
          <div
            className="dk-srcs"
            style={{
              gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))",
            }}
          >
            {list
              .filter(
                (e) =>
                  filter === "all" ||
                  (filter === "attention" ? rank(e) < 4 : !e.reachable),
              )
              .filter(
                (e) =>
                  !text.trim() ||
                  `${e.name} ${customer(e)}`
                    .toLowerCase()
                    .includes(text.trim().toLowerCase()),
              )
              .map((e) => (
                <EnvCard
                  key={e.id}
                  e={e}
                  customer={customer(e)}
                  info={infra.data?.find((x) => x.id === e.id) ?? null}
                  sched={
                    sched.data?.servers.find((x) => x.id === e.id)?.scheduler ??
                    null
                  }
                />
              ))}
          </div>
        </>
      )}
      {list.length > 0 && shown === "table" && (
        <DataTable
          id="splunk-environments"
          rows={list}
          rowKey={(e) => e.id}
          onRow={(e) => navigate(`/infrastructure/${e.id}`)}
          rowLabel={(e) => e.name}
          search={(e) => `${e.name} ${customer(e)}`}
          searchLabel="Search environment or customer"
          columns={[
            {
              key: "name",
              head: "Environment",
              sort: (e) => e.name,
              cell: (e) => e.name,
            },
            {
              key: "customer",
              head: "Customer",
              sort: customer,
              cell: customer,
            },
            {
              key: "conn",
              head: "Connection",
              sort: (e) => Number(e.reachable),
              cell: (e) => (
                <Pill
                  state={e.reachable ? "healthy" : "unknown"}
                  label={e.reachable ? "Reachable" : "Unavailable"}
                />
              ),
            },
            {
              key: "health",
              head: "Splunk health",
              sort: rank,
              cell: (e) => <Pill state={e.health} />,
            },
            {
              key: "cpu",
              head: "CPU",
              align: "right",
              sort: (e) => e.resources?.cpuPercent ?? -1,
              cell: (e) => pct(e.resources?.cpuPercent),
            },
            {
              key: "mem",
              head: "Memory",
              align: "right",
              sort: (e) => e.resources?.memPercent ?? -1,
              cell: (e) => pct(e.resources?.memPercent),
            },
            {
              key: "disk",
              head: "Disk used",
              align: "right",
              sort: (e) => e.resources?.disk?.usedPercent ?? -1,
              cell: (e) => pct(e.resources?.disk?.usedPercent),
            },
            {
              key: "read",
              head: "Last read",
              sort: (e) => e.lastRead ?? "",
              cell: (e) => (e.lastRead ? `${sinceAgo(e.lastRead)}` : "Never"),
            },
          ]}
        />
      )}
    </>
  );
}

interface InfraRow {
  id: string;
  health: { notGreen?: Array<{ name: string; health: string }> } | null;
}

// One Splunk environment in the fleet: connection, Splunk's own health, the server under it, the scheduler, the
// newest warnings and the last read. Application and server are judged apart.
function EnvCard({
  e,
  customer,
  info,
  sched,
}: {
  e: Env;
  customer: string;
  info: InfraRow | null;
  sched: Sched["servers"][number]["scheduler"];
}) {
  const app: DeckTone = !e.reachable ? "unk" : toneOfCondition(e.health);
  const srv: DeckTone =
    !e.reachable || !e.resources
      ? "unk"
      : toneOfCondition(e.infrastructure.condition);
  const tone =
    app === "bad" || srv === "bad"
      ? "bad"
      : app === "warn" || srv === "warn"
        ? "warn"
        : undefined;
  const notGreen = info?.health?.notGreen ?? [];
  const r = e.resources;
  return (
    <article
      className={`dk-src${tone ? ` t-${tone}` : ""}`}
      aria-label={e.name}
    >
      <span className="dk-cust-top">
        <span className="dk-src-id">
          <strong
            title={e.name}
            style={{ fontFamily: "var(--font)", fontSize: 15, fontWeight: 600 }}
          >
            {e.name}
          </strong>
          <span className="dk-note">{customer}</span>
        </span>
        <Tag tone={e.reachable ? "ok" : "unk"}>
          {e.reachable ? "Connected" : "Unavailable"}
        </Tag>
      </span>
      <span className="dk-cust-line">{meaningOf(e)}</span>
      <span className="dk-areas">
        <span className="dk-area">
          <span className="dk-area-name">Splunk application</span>
          <Tag tone={app}>
            {app === "unk"
              ? "Unknown"
              : app === "ok"
                ? "Healthy"
                : app === "bad"
                  ? "Failing"
                  : "Warning"}
          </Tag>
        </span>
        <span className="dk-area">
          <span className="dk-area-name">Server under Splunk</span>
          <Tag tone={srv}>
            {srv === "unk"
              ? "No reading"
              : srv === "ok"
                ? "Within limits"
                : srv === "bad"
                  ? "Over a limit"
                  : "Near a limit"}
          </Tag>
        </span>
      </span>
      {r ? (
        <span className="dk-cust-checks">
          {(
            [
              ["CPU", r.cpuPercent],
              ["Memory", r.memPercent],
              [
                `Disk ${r.disk?.mount ?? ""}`.trim(),
                r.disk?.usedPercent ?? null,
              ],
            ] as Array<[string, number | null]>
          ).map(([n, v]) => (
            <span key={n} className="dk-meter-row">
              <span>{n}</span>
              <Meter percent={v} tone={meterTone(v)} label={n} />
              <span className="mono">{fixed(v)}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="dk-note">No fresh CPU, memory or disk reading.</span>
      )}
      <span className="dk-cust-row">
        <span>Scheduled searches</span>
        <span>
          {sched
            ? sched.condition === "healthy"
              ? `keeping up · ${sched.runs} runs`
              : `${sched.errored} errored, ${sched.skipped} skipped`
            : "no reading"}
        </span>
      </span>
      {notGreen.length > 0 && (
        <ul className="dk-lines">
          {notGreen.slice(0, 2).map((f) => (
            <li key={f.name}>
              <Tag tone={f.health === "red" ? "bad" : "warn"}>
                {f.health === "red" ? "Red" : "Yellow"}
              </Tag>
              <span>{healthMeaning(f.name)}</span>
            </li>
          ))}
        </ul>
      )}
      <span className="dk-cust-foot">
        <span className="dk-note">
          {e.lastRead ? `Read ${sinceAgo(e.lastRead)}` : "Never read"}
        </span>
        <Go to={`/infrastructure/${e.id}`}>View environment</Go>
      </span>
    </article>
  );
}

// Customer · Splunk: a summary of this customer's Splunk, one card per Splunk Operations view, each with a button to
// the full view. Splunk's own health (the application) and the server under it are judged separately.
interface EnvDetail {
  id: string;
  name: string;
  health: {
    value: {
      condition: string;
      explanation: string;
      actual?: string;
      features?: number;
      notGreen?: Array<{ name: string; health: string; reasons?: string[] }>;
    };
    observed_at: string;
  } | null;
  metrics: {
    value: {
      hosts: Array<{ host: string; load1m: number | null }>;
      queueFillPercent?: number | null;
    };
    observed_at: string;
  } | null;
  history: {
    resources: Array<{
      time: string;
      cpuPercent: number | null;
      memPercent: number | null;
    }>;
  } | null;
  historyError: string | null;
  conclusion: string | null;
  issues: Array<{
    id: string;
    title: string;
    condition: string;
    closed_at: string | null;
  }>;
}
interface Diag {
  error: string | null;
  readAt: string;
  totals?: { errors: number; warnings: number; worth: number; fresh: number };
  patterns?: Array<{
    id: string;
    level: string;
    component: string;
    harm: string;
    area: string;
    count: number;
    worth: boolean;
    class: string;
  }>;
}
interface Sched {
  servers: Array<{
    id: string;
    scheduler: {
      runs: number;
      errored: number;
      skipped: number;
      late: number;
      condition: string;
      explanation: string;
    } | null;
    observed_at: string | null;
  }>;
}
interface Fwd {
  connection_id: string;
  name: string;
  condition: string | null;
  actual: string | null;
}

const meterTone = (v: number | null | undefined): DeckTone =>
  v == null ? "unk" : v >= 90 ? "bad" : v >= 75 ? "warn" : "info";
const fixed = (v: number | null | undefined) =>
  v == null ? "—" : `${Math.round(v)}%`;

export function CustomerSplunk({ customerId }: { customerId: string }) {
  const { tick } = useScope();
  const { data, error } = useLoad(
    () =>
      api.get<{ environments: Env[] }>(
        `/console/overview?customerId=${customerId}`,
      ),
    [customerId, tick],
  );
  const envs =
    data?.environments.filter((e) => e.customerId === customerId) ?? [];
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Skeleton rows={6} />;
  if (envs.length === 0)
    return (
      <EmptyState
        title="No Splunk connected for this customer"
        action={
          <Link className="btn btn-sm" to="/connections">
            Connect a Splunk
          </Link>
        }
      >
        OpsX reads Splunk's health, its server and its scheduled searches once a
        connection exists.
      </EmptyState>
    );
  return (
    <div className="dk-page">
      {envs.map((e) => (
        <CustomerSplunkEnv key={e.id} e={e} />
      ))}
    </div>
  );
}

export function CustomerSplunkEnv({ e, here }: { e: Env; here?: boolean }) {
  const d = useLoad(
    () => api.get<EnvDetail>(`/infrastructure/${e.id}?hours=24`),
    [e.id],
  );
  const diag = useLoad(
    () => api.get<Diag>(`/logs/splunkd/${e.id}?range=1d`),
    [e.id],
  );
  const sched = useLoad(
    () => api.get<Sched>("/telemetry/scheduled-searches"),
    [e.id],
  );
  const fwd = useLoad(
    () => api.get<Fwd[]>(`/splunk/forwarders?customerId=${e.customerId ?? ""}`),
    [e.id],
  );
  const h = d.data?.health?.value ?? null;
  const notGreen = h?.notGreen ?? [];
  const appTone: DeckTone = !e.reachable ? "unk" : toneOfCondition(e.health);
  const srvTone: DeckTone =
    !e.reachable || !e.resources
      ? "unk"
      : toneOfCondition(e.infrastructure.condition);
  const res = e.resources;
  const cpuAll = (d.data?.history?.resources ?? [])
    .slice(-36)
    .map((r) => ({
      key: r.time,
      value: r.cpuPercent,
      normal: null,
      title: `${new Date(r.time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: CPU ${r.cpuPercent ?? "not read"}%`,
    }));
  const s = sched.data?.servers.find((x) => x.id === e.id)?.scheduler ?? null;
  const fwds = fwd.data?.filter((f) => f.connection_id === e.id) ?? [];
  const fwdBad = fwds.filter(
    (f) => f.condition && f.condition !== "healthy",
  ).length;
  // Patterns with the same plain meaning are one line, with their counts added.
  const worth = Object.values(
    (diag.data?.patterns ?? [])
      .filter((p) => p.worth)
      .reduce<
        Record<
          string,
          {
            id: string;
            level: string;
            harm: string;
            count: number;
            components: string[];
          }
        >
      >((a, p) => {
        const k = `${p.level === "WARN" ? "w" : "e"}|${p.harm}`;
        const cur = a[k] ?? {
          id: p.id,
          level: p.level,
          harm: p.harm,
          count: 0,
          components: [],
        };
        cur.count += p.count;
        if (!cur.components.includes(p.component))
          cur.components.push(p.component);
        a[k] = cur;
        return a;
      }, {}),
  )
    .sort((x, y) => y.count - x.count)
    .slice(0, 3);
  const open = d.data?.issues.filter((i) => !i.closed_at) ?? [];
  return (
    <>
      <Card
        wide
        tone={
          appTone === "bad" || srvTone === "bad"
            ? "bad"
            : appTone === "warn" || srvTone === "warn"
              ? "warn"
              : undefined
        }
        title={here ? "What OpsX reads from this Splunk" : e.name}
        tag={
          <Tag tone={e.reachable ? "ok" : "unk"}>
            {e.reachable ? "Connected" : "Integration unavailable"}
          </Tag>
        }
        action={
          here ? undefined : (
            <Go to={`/infrastructure/${e.id}`}>View environment</Go>
          )
        }
      >
        <p className="dk-sentence">{meaningOf(e)}</p>
        <div className="dk-tiles">
          <span className="dk-tile">
            Splunk application
            <Tag tone={appTone}>
              {!e.reachable
                ? "Unknown"
                : e.health === "healthy"
                  ? "Healthy"
                  : e.health === "broken"
                    ? "Failing"
                    : e.health === "degraded"
                      ? "Warning"
                      : "Unknown"}
            </Tag>
            <span>{h?.actual ?? "health report not read"}</span>
          </span>
          <span className="dk-tile">
            Server under Splunk
            <Tag tone={srvTone}>
              {srvTone === "unk"
                ? "No reading"
                : srvTone === "ok"
                  ? "Within limits"
                  : srvTone === "bad"
                    ? "Over a limit"
                    : "Near a limit"}
            </Tag>
            <span>
              {res
                ? `${d.data?.metrics?.value.hosts.length ?? 1} host read`
                : "no fresh reading"}
            </span>
          </span>
          <span className="dk-tile">
            Open problems
            <b className={open.length ? "t-bad" : undefined}>{open.length}</b>
            <span>on this Splunk</span>
          </span>
          <span className="dk-tile">
            Last read<b>{e.lastRead ? `${sinceAgo(e.lastRead)}` : "never"}</b>
            <span>health every 5 min</span>
          </span>
        </div>
        {notGreen.length > 0 && (
          <ul className="dk-lines">
            {notGreen.slice(0, 3).map((f) => (
              <li key={f.name}>
                <Tag tone={f.health === "red" ? "bad" : "warn"}>
                  {f.health === "red" ? "Red" : "Yellow"}
                </Tag>
                <span>{healthMeaning(f.name)}</span>
                <span>{f.name.split(/›|>/).pop()!.trim()}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="dk-grid3">
        <Card
          title="Server performance"
          tag={<Tag tone={srvTone}>{res ? "Last reading" : "No reading"}</Tag>}
        >
          {!res ? (
            <p className="dk-note">
              Splunk didn't give OpsX a recent CPU, memory or disk reading for
              this server.
            </p>
          ) : (
            <>
              {(
                [
                  ["CPU", res.cpuPercent],
                  ["Memory", res.memPercent],
                  [
                    `Disk ${res.disk?.mount ?? ""}`.trim(),
                    res.disk?.usedPercent ?? null,
                  ],
                ] as Array<[string, number | null]>
              ).map(([name, v]) => (
                <span key={name} className="dk-cust-checks">
                  <span className="dk-cust-row">
                    <span>{name}</span>
                    <span className="mono">{fixed(v)}</span>
                  </span>
                  <Meter percent={v} tone={meterTone(v)} label={name} />
                </span>
              ))}
              {cpuAll.filter((p) => p.value !== null).length >= 6 && (
                <>
                  <MiniBars
                    points={cpuAll}
                    label="CPU over the last readings"
                    height={36}
                  />
                  <span className="dk-axis">
                    <span>CPU, recent 10-min readings</span>
                    <span>gaps = no reading</span>
                  </span>
                </>
              )}
            </>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">
              Read from Splunk's own introspection
            </span>
            <Go to={`/infrastructure/${e.id}?view=performance`}>
              View performance
            </Go>
          </span>
        </Card>
        <Card
          title="Internal diagnostics"
          tone={
            worth.some((p) => p.level === "ERROR" || p.level === "FATAL")
              ? "warn"
              : undefined
          }
          tag={
            diag.data?.totals ? (
              <Tag tone={diag.data.totals.worth ? "warn" : "ok"}>
                {diag.data.totals.worth
                  ? `${diag.data.totals.worth} worth a look`
                  : "Nothing notable"}
              </Tag>
            ) : undefined
          }
        >
          {diag.error || diag.data?.error ? (
            <p className="dk-note">
              Splunk's internal log couldn't be read
              {diag.data?.error ? `: ${diag.data.error}` : ""}.
            </p>
          ) : !diag.data ? (
            <Skeleton rows={3} />
          ) : (
            <>
              <span className="dk-facts">
                <span>
                  <b
                    className={diag.data.totals?.errors ? "t-warn" : undefined}
                  >
                    {diag.data.totals?.errors ?? "—"}
                  </b>
                  Errors, 24 h
                </span>
                <span>
                  <b>{diag.data.totals?.warnings ?? "—"}</b>Warnings, 24 h
                </span>
                <span>
                  <b>{diag.data.totals?.fresh ?? "—"}</b>New today
                </span>
              </span>
              {worth.length ? (
                <ul className="dk-lines">
                  {worth.map((p) => (
                    <li key={p.id}>
                      <Tag tone={p.level === "WARN" ? "warn" : "bad"}>
                        {p.level === "WARN" ? "Warning" : "Error"}
                      </Tag>
                      <span title={p.components.join(", ")}>{p.harm}</span>
                      <span>{p.count}×</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="dk-note">
                  Everything Splunk logged is known background noise.
                </p>
              )}
            </>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">splunkd.log, read-only</span>
            <Go to={`/splunk/diagnostics?server=${e.id}`}>View diagnostics</Go>
          </span>
        </Card>
        <Card
          title="Scheduled searches"
          tone={s && s.condition !== "healthy" ? "warn" : undefined}
          tag={
            s ? (
              <Tag tone={toneOfCondition(s.condition)}>
                {s.condition === "healthy" ? "Keeping up" : "Falling behind"}
              </Tag>
            ) : undefined
          }
        >
          {sched.error ? (
            <p className="dk-note">Couldn't read the scheduler.</p>
          ) : !sched.data ? (
            <Skeleton rows={3} />
          ) : !s ? (
            <p className="dk-note">
              OpsX has no scheduler reading for this Splunk yet.
            </p>
          ) : (
            <>
              <p className="dk-sentence">{s.explanation}</p>
              <span className="dk-facts">
                <span>
                  <b>{s.runs}</b>Runs
                </span>
                <span>
                  <b className={s.errored ? "t-warn" : undefined}>
                    {s.errored}
                  </b>
                  Errored
                </span>
                <span>
                  <b className={s.skipped ? "t-warn" : undefined}>
                    {s.skipped}
                  </b>
                  Skipped
                </span>
              </span>
            </>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">Last scheduler window</span>
            <Go to="/splunk/searches">View searches</Go>
          </span>
        </Card>
        <Card
          title="Forwarders"
          tag={
            fwd.data ? (
              <Tag tone={fwdBad ? "bad" : fwds.length ? "ok" : "unk"}>
                {fwds.length
                  ? `${fwds.length - fwdBad} of ${fwds.length} connected`
                  : "None seen"}
              </Tag>
            ) : undefined
          }
        >
          {fwd.error ? (
            <p className="dk-note">Couldn't read forwarders.</p>
          ) : !fwd.data ? (
            <Skeleton rows={2} />
          ) : fwds.length === 0 ? (
            <p className="dk-note">
              This Splunk reports no forwarders connecting to it. Data may
              arrive another way, such as HEC.
            </p>
          ) : (
            <ul className="dk-lines">
              {fwds.slice(0, 4).map((f) => (
                <li key={f.name}>
                  <Tag tone={toneOfCondition(f.condition)}>
                    {f.condition === "healthy"
                      ? "Connected"
                      : f.condition
                        ? "Not connected"
                        : "Unknown"}
                  </Tag>
                  <span>{f.name}</span>
                  <span>{f.actual ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">As Splunk reports them</span>
            <Go to="/splunk/forwarders">View forwarders</Go>
          </span>
        </Card>
        <Card
          title="Recent warnings"
          tone={open.length ? "bad" : undefined}
          className="dk-span2"
        >
          {d.error ? (
            <p className="dk-note">Couldn't read this environment.</p>
          ) : !d.data ? (
            <Skeleton rows={2} />
          ) : open.length ? (
            <ul className="dk-lines">
              {open.slice(0, 4).map((i) => (
                <li key={i.id}>
                  <Tag tone={toneOfCondition(i.condition)}>Open</Tag>
                  <Link to={`/issues/${i.id}`}>{i.title}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dk-sentence">
              {d.data.conclusion ?? "No open problem on this Splunk."}
            </p>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">
              Problems OpsX opened for this Splunk
            </span>
            <Go to="/issues">View issues</Go>
          </span>
        </Card>
      </div>
    </>
  );
}
