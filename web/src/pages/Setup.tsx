import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Circle, Minus, X } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Section, StateBadge, toneOf, Topbar, Verdict } from "../kit";
import { ago } from "./Baseline";
import { Explain } from "../app/explain";

// Connections area: Onboarding & doctor · Integrations · Notifications · Manage connections.

export const CONNECTION_TABS = [
  { label: "Onboarding", to: "/connections" },
  { label: "Connections", to: "/connections/manage" },
  { label: "Technical Baselines", to: "/connections/baselines" },
  { label: "Notifications", to: "/connections/notifications" },
  { label: "Integrations", to: "/connections/integrations" },
  { label: "Lab", to: "/lab" },
  { label: "Administration", to: "/admin/audit" },
];

interface Conn {
  id: string;
  name: string;
  kind: string;
  customer_id: string | null;
  customer_name: string | null;
  status: string;
  has_secret: boolean;
  last_test_at: string | null;
  last_test_result: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
    fix?: string;
  }> | null;
  health: { value: { condition: string }; observed_at: string } | null;
}
interface Customer {
  id: string;
  name: string;
  status: string;
}
interface Onboarding {
  customer: { id: string; name: string; status: string; updated_at: string };
  steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
  }>;
  ready: boolean;
}

const ICON = {
  ok: <Check size={14} />,
  warn: <Minus size={14} />,
  fail: <X size={14} />,
  skip: <Circle size={10} />,
};
const METHOD: Record<string, string> = {
  splunk: "read-only role · REST 8089",
  slack: "incoming webhook",
  aws: "IAM read-only role",
  email: "SMTP",
  http: "HTTP",
};

// --- Onboarding & doctor: "Is this customer ready to go live, and which connection needs fixing?" --------

export function Onboarding() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const [pick, setPick] = useState("");
  const [doc, setDoc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const list = customers.data ?? [];
  const notLive = list.filter((c) => c.status !== "live");
  const customer = list.find((c) => c.id === pick) ?? notLive[0] ?? list[0];
  const ob = useLoad(
    () =>
      customer
        ? api.get<Onboarding>(`/onboarding/${customer.id}`)
        : Promise.resolve(null),
    [customer?.id],
  );
  const all = conns.data ?? [];
  const mine = all.filter((k) => k.customer_id === customer?.id);
  const doctorConn =
    all.find((k) => k.id === doc) ??
    mine.find((k) => k.status !== "ok") ??
    mine[0] ??
    all[0];
  const healthy = all.filter((k) => k.status === "ok");
  const stale = all.filter(
    (k) =>
      !k.last_test_at ||
      Date.now() - new Date(k.last_test_at).getTime() > 30 * 86_400_000,
  );
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      conns.reload();
      ob.reload();
      customers.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Topbar
        crumbs={["Connections", "Onboarding & doctor"]}
        tabs={CONNECTION_TABS}
      />
      <PageHead
        title="Onboarding & Connections"
        sub="New customers start in shadow mode · fix any connection from one place"
        actions={
          lead && (
            <Link className="btn btn-primary" to="/customers">
              Onboard customer
            </Link>
          )
        }
      />
      <ErrorNote error={error ?? customers.error ?? conns.error} />
      {(!customers.data || !conns.data) && <Loading />}
      {customers.data && conns.data && (
        <>
          <Verdict
            state={
              healthy.length < all.length || stale.length
                ? "degraded"
                : "healthy"
            }
            meta={[`${list.length} customers · ${all.length} connections`]}
            title={
              healthy.length < all.length
                ? `${all.length - healthy.length} connection${all.length - healthy.length > 1 ? "s" : ""} need fixing`
                : notLive.length
                  ? `${notLive.length} customer${notLive.length > 1 ? "s" : ""} still onboarding`
                  : stale.length
                    ? `${stale.length} connection${stale.length > 1 ? "s" : ""} not tested in 30 days`
                    : "Every customer live, every connection healthy"
            }
            facts={[
              {
                label: "Live customers",
                value: String(list.filter((c) => c.status === "live").length),
              },
              {
                label: "Shadow / onboarding",
                value: String(notLive.length),
                note: notLive.length ? "no alerts yet" : "none",
              },
              {
                label: "Connections healthy",
                value: `${healthy.length} of ${all.length}`,
                note: "pass the Connection Doctor",
              },
              {
                label: "Doctor not run in 30 days",
                value: String(stale.length),
              },
            ]}
          />
          <div className="split">
            {customer && ob.data && (
              <Section
                className="side-col"
                style={{ flex: "1 1 380px", alignSelf: "flex-start" }}
                title={
                  <span
                    className="row"
                    style={{ gap: 8, alignItems: "center" }}
                  >
                    <select
                      aria-label="Customer"
                      value={customer.id}
                      onChange={(e) => setPick(e.target.value)}
                      style={{ height: 32 }}
                    >
                      {list.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </span>
                }
                sub={
                  customer.status === "live"
                    ? "Live · alerts and notifications on"
                    : `${customer.status} since ${when(ob.data.customer.updated_at)} · no alerts or notifications`
                }
                actions={
                  <StateBadge
                    value={customer.status === "live" ? "healthy" : "unknown"}
                    label={customer.status}
                  />
                }
              >
                <ol className="obsteps">
                  {ob.data.steps.map((s) => (
                    <li key={s.name}>
                      <span className={`n tone-${toneOf(s.state)}`}>
                        {ICON[s.state]}
                      </span>
                      <span className="stack" style={{ gap: 2 }}>
                        <span>{s.name}</span>
                        <span className="small muted">{s.detail}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                {customer.status !== "live" &&
                  (lead && ob.data.ready ? (
                    <button
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() =>
                        act(() =>
                          api.patch(`/customers/${customer.id}`, {
                            status: "live",
                          }),
                        )
                      }
                    >
                      Go live — start alerts and notifications
                    </button>
                  ) : (
                    <button className="btn btn-dashed-muted" disabled>
                      Go live · available when all checks pass
                    </button>
                  ))}
              </Section>
            )}
            <div className="main-col stack" style={{ flex: "1.4 1 520px" }}>
              {doctorConn && (
                <Section
                  title={`Connection Doctor · ${doctorConn.name}`}
                  sub={`Step by step — shows exactly where the connection fails · tested ${doctorConn.last_test_at ? ago(doctorConn.last_test_at) : "never"}`}
                  actions={
                    role !== "viewer" && (
                      <button
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() =>
                          act(() =>
                            api.post(`/connections/${doctorConn.id}/test`),
                          )
                        }
                      >
                        {busy ? "Testing…" : "Run again"}
                      </button>
                    )
                  }
                >
                  {doctorConn.last_test_result ? (
                    <>
                      <div className="doctiles">
                        {doctorConn.last_test_result.map((c) => (
                          <div
                            key={c.name}
                            className="dt"
                          >
                            <span className={`tone-${toneOf(c.state)}`}>
                              {ICON[c.state]}
                            </span>
                            <strong className="small">{c.name}</strong>
                            <span className="small muted">
                              {c.detail.length > 60
                                ? `${c.detail.slice(0, 60)}…`
                                : c.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                      {doctorConn.last_test_result
                        .filter((c) => c.fix && c.state !== "ok")
                        .map((c) => (
                          <div
                            key={c.name}
                            className={`alert ${c.state === "fail" ? "alert-bad" : "alert-warn"} small`}
                          >
                            <strong>Fix:</strong> {c.fix}
                          </div>
                        ))}
                    </>
                  ) : (
                    <p className="muted small">Not tested yet.</p>
                  )}
                </Section>
              )}
              <Section
                title={`Connections · ${customer?.name ?? "all"}`}
                sub="Click a row to see its Connection Doctor"
              >
                <div className="flush-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Server / service</th>
                        <th>Method</th>
                        <th>Status</th>
                        <th>Last success</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {(mine.length ? mine : all).map((k) => (
                        <tr
                          key={k.id}
                          className={`select-row${doctorConn?.id === k.id ? " on" : ""}`}
                          onClick={() => setDoc(k.id)}
                        >
                          <td>
                            {k.name}
                            <div className="small muted">
                              {k.customer_name ?? "shared"}
                            </div>
                          </td>
                          <td className="small">{METHOD[k.kind] ?? k.kind}</td>
                          <td>
                            <StateBadge
                              value={
                                k.status === "ok"
                                  ? "healthy"
                                  : k.status === "failed"
                                    ? "broken"
                                    : k.status === "partial"
                                      ? "degraded"
                                      : "unknown"
                              }
                              label={
                                k.status === "ok"
                                  ? "Healthy"
                                  : k.status === "failed"
                                    ? "Failed"
                                    : k.status === "partial"
                                      ? "Partly"
                                      : "Not tested"
                              }
                            />
                          </td>
                          <td className="small">
                            {k.health
                              ? ago(k.health.observed_at)
                              : k.last_test_at
                                ? ago(k.last_test_at)
                                : "never"}
                          </td>
                          <td>
                            {role !== "viewer" && (
                              <button
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={(e) => (
                                  e.stopPropagation(),
                                  setDoc(k.id),
                                  act(() =>
                                    api.post(`/connections/${k.id}/test`),
                                  )
                                )}
                              >
                                Test
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            </div>
          </div>
          <p className="muted small"><Explain>{"Read-only accounts only. Secrets are kept encrypted and never displayed. Add, trust certificates, discover or delete under \"Manage\"."}</Explain></p>
        </>
      )}
    </>
  );
}

// --- Integrations: "What can OpsX read, and with which permission?" ------------------------------

const CATALOG: Array<{
  kind: string;
  name: string;
  what: string;
  reads: string;
  permission: string;
  status: "built" | "planned" | "locked";
}> = [
  {
    kind: "splunk",
    name: "Splunk Enterprise",
    what: "SIEM connector",
    reads:
      "source freshness, licence usage, health report, _introspection, forwarders, index settings",
    permission: "read-only role (search, list_health), REST 8089",
    status: "built",
  },
  {
    kind: "slack",
    name: "Slack",
    what: "notifications",
    reads: "sends issue messages to a channel",
    permission: "incoming webhook URL",
    status: "built",
  },
  {
    kind: "email",
    name: "Email (SMTP)",
    what: "notifications & approvals",
    reads: "approval and issue emails",
    permission: "SMTP account",
    status: "planned",
  },
  {
    kind: "aws",
    name: "AWS CloudWatch",
    what: "server metrics",
    reads: "CPU, memory, disk, network of EC2 servers",
    permission: "IAM read-only role",
    status: "planned",
  },
  {
    kind: "ssm",
    name: "AWS SSM",
    what: "server checks & commands",
    reads: "read-only checks; workflow commands later",
    permission: "read role + separate run role (needs approval)",
    status: "locked",
  },
  {
    kind: "push",
    name: "Push API / OpenTelemetry",
    what: "any tool can send status",
    reads: "heartbeats and results from scripts or agents",
    permission: "API token per customer",
    status: "planned",
  },
  {
    kind: "sentinel",
    name: "Microsoft Sentinel",
    what: "second SIEM connector",
    reads: "Health table, data connector status, usage",
    permission: "read-only app registration",
    status: "planned",
  },
  {
    kind: "itsm",
    name: "ServiceNow / Jira",
    what: "tickets & changes",
    reads: "sync change requests and issues",
    permission: "integration user",
    status: "planned",
  },
];

export function Integrations() {
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  return (
    <>
      <Topbar crumbs={["Connections", "Integrations"]} tabs={CONNECTION_TABS} />
      <PageHead
        title="Integrations"
        sub="What OpsX can read, and with which permission. Adding a vendor = adding a connector."
      />
      <ErrorNote error={conns.error} />
      <div
        className="grid2"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}
      >
        {CATALOG.map((c) => {
          const mine = (conns.data ?? []).filter((k) => k.kind === c.kind);
          const ok = mine.filter((k) => k.status === "ok");
          const last =
            mine
              .map((k) => k.health?.observed_at ?? k.last_test_at)
              .filter(Boolean)
              .sort()
              .pop() ?? null;
          const state =
            c.status !== "built"
              ? c.status
              : mine.length
                ? ok.length === mine.length
                  ? "connected"
                  : "attention"
                : "not connected";
          return (
            <Section
              key={c.name}
              title={c.name}
              sub={`${c.what}${mine.length ? ` · ${mine.length} instance${mine.length > 1 ? "s" : ""}` : ""}`}
              actions={
                <StateBadge
                  value={
                    state === "connected"
                      ? "healthy"
                      : state === "attention"
                        ? "degraded"
                        : "unknown"
                  }
                  label={
                    state === "connected"
                      ? "Connected"
                      : state === "attention"
                        ? "Needs attention"
                        : state === "not connected"
                          ? "Not connected"
                          : state === "locked"
                            ? "Locked"
                            : "Planned"
                  }
                />
              }
            >
              <span className="small">
                <span className="muted">Reads:</span> {c.reads}
              </span>
              <span className="small">
                <span className="muted">Permission:</span> {c.permission}
              </span>
              {c.status === "built" && (
                <span className="small muted">
                  {last
                    ? `last success ${ago(last)}`
                    : "no successful read yet"}
                </span>
              )}
              {c.status === "locked" && (
                <span className="small muted">
                  Needs a security design and approved changes before it is
                  built.
                </span>
              )}
            </Section>
          );
        })}
      </div>
      <p className="muted small"><Explain>{"Reading is always read-only. Commands would use a separate role and need approval. Planned items are not built yet."}</Explain></p>
    </>
  );
}

// --- Notifications: "Who gets told what, and how does an approval stay safe?" -----------------------

export function Notifications() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const issues = useLoad(() =>
    api.get<{
      open: Array<{
        id: string;
        title: string;
        condition: string;
        explanation: string;
        customer_name: string | null;
        connection_name: string | null;
        investigation: { conclusion?: string } | null;
      }>;
    }>("/issues"),
  );
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const slack = (conns.data ?? []).filter((k) => k.kind === "slack");
  const sample = issues.data?.open[0];
  const test = async (id: string) => {
    setError(null);
    try {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <Topbar
        crumbs={["Connections", "Notifications"]}
        tabs={CONNECTION_TABS}
      />
      <PageHead
        title="Notifications & approvals"
        sub="Who gets told what, where — and how an approval stays safe."
      />
      <ErrorNote error={error ?? conns.error} />
      <div className="split">
        <div className="main-col stack">
          <Section title="Channels">
            {slack.length === 0 && (
              <p className="small muted">
                No Slack channel yet. Add a Slack connection (host
                hooks.slack.com, webhook URL as the secret) under{" "}
                <Link to="/connections/manage">Manage</Link>.
              </p>
            )}
            {slack.map((k) => (
              <div
                key={k.id}
                className="row"
                style={{
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>
                  <strong>Slack</strong> · {k.name}
                  <div className="small muted">
                    issue messages ·{" "}
                    {k.has_secret ? "webhook stored" : "no webhook"}
                  </div>
                </span>
                <span className="row" style={{ gap: 8, alignItems: "center" }}>
                  <StateBadge
                    value={k.has_secret ? "healthy" : "unknown"}
                    label={k.has_secret ? "Ready" : "No webhook"}
                  />
                  {lead && (
                    <button className="btn btn-sm" onClick={() => test(k.id)}>
                      {sent === k.id ? "Sent ✓" : "Send test"}
                    </button>
                  )}
                </span>
              </div>
            ))}
            <div
              className="row"
              style={{ justifyContent: "space-between", gap: 8 }}
            >
              <span>
                <strong>Email</strong> · Microsoft 365 / SMTP
                <div className="small muted">approval and issue emails</div>
              </span>
              <StateBadge value="unknown" label="Planned" />
            </div>
          </Section>
          <Section title="Who gets what" sub="What OpsX sends today">
            <div className="flush-table">
              <table>
                <tbody>
                  {[
                    [
                      "New issue · Broken, Degraded or Unknown",
                      "Slack channel",
                      "live customers and shared servers · once per cause",
                    ],
                    [
                      "Issue gets worse (→ Broken)",
                      "Slack channel",
                      "same rules",
                    ],
                    [
                      "Recovery verified (3 Healthy checks)",
                      "Slack channel",
                      "only if the issue was sent",
                    ],
                    [
                      "Maintenance window",
                      "muted",
                      "evidence and issues still recorded",
                    ],
                    ["Onboarding / shadow customers", "never", "until Go live"],
                    [
                      "Change waiting for approval",
                      "OpsX sidebar badge",
                      "Slack / email approval: planned",
                    ],
                  ].map(([what, where, rule]) => (
                    <tr key={what}>
                      <td>{what}</td>
                      <td className="small">{where}</td>
                      <td className="small muted">{rule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <Section title="How an approval stays safe">
            {[
              "Only a SOC Lead or Admin approves — and never their own request.",
              "Every decision is signed with the person's name and written to the audit log.",
              "Approving opens the maintenance window; it does not run anything.",
              "Approving from Slack or email is planned: buttons will only open OpsX, where you sign in (email scanners click links, so a link alone never approves).",
            ].map((t) => (
              <span key={t} className="small">
                ✓ {t}
              </span>
            ))}
          </Section>
        </div>
        <Section
          className="side-col"
          title="Slack preview"
          sub={
            sample
              ? "The message for the newest open issue"
              : "Appears when an issue is open"
          }
          style={{ alignSelf: "flex-start" }}
        >
          {sample ? (
            <div className="slackmsg">
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                <span
                  className="logo"
                  style={{ width: 28, height: 28, fontSize: 12 }}
                >
                  Ox
                </span>
                <strong>OpsX</strong>
                <span className="chip" style={{ height: 18 }}>
                  APP
                </span>
              </div>
              <span>
                <StateBadge value={sample.condition} />{" "}
                <strong>
                  {sample.condition.charAt(0).toUpperCase() +
                    sample.condition.slice(1)}
                </strong>{" "}
                — {sample.customer_name ?? `Shared · ${sample.connection_name}`}{" "}
                · {sample.title}
              </span>
              <span className="small">Why: {sample.explanation}</span>
              {sample.investigation?.conclusion && (
                <span className="small">
                  OpsX investigated: {sample.investigation.conclusion}
                </span>
              )}
            </div>
          ) : (
            <p className="muted small">No open issue right now.</p>
          )}
        </Section>
      </div>
    </>
  );
}
