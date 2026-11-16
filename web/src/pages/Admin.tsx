import { Link } from "react-router-dom";
import { useMemo, useState, type FormEvent } from "react";
import { api, ROLE_LABEL, when, type Role } from "../api";
import { useAuth } from "../auth";
import { Badge, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Bars, Section, Topbar } from "../kit";

// Admin area: Users & roles (admin) · Audit log · Platform health (admin, SOC lead) · Email sign-in (admin).
function AdminBar({ here }: { here: string }) {
  const role = useAuth().me?.user.role;
  const tabs = [
    ...(role === "admin"
      ? [{ label: "Users & roles", to: "/admin/users" }]
      : []),
    { label: "Audit log", to: "/admin/audit" },
    { label: "Platform health", to: "/admin/platform" },
    ...(role === "admin"
      ? [{ label: "Email sign-in", to: "/admin/email" }]
      : []),
  ];
  return <Topbar crumbs={["Admin", here]} tabs={tabs} />;
}
import { ChangePasswordForm } from "./AuthPages";
import { MailAccountsCard, MailApps } from "./MailAccounts";

interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  mfa_enabled: boolean;
  disabled: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
}
const ROLES: Role[] = ["viewer", "engineer", "soc_lead", "admin"];

export function Users() {
  const { me } = useAuth();
  const { data, error, reload } = useLoad(() => api.get<User[]>("/users"));
  const [f, setF] = useState({ name: "", email: "", role: "engineer" });
  const [secret, setSecret] = useState<{
    who: string;
    password: string;
  } | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (err) {
      setActionError(err);
    }
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    act(async () => {
      const r = await api.post<{ temporaryPassword: string }>("/users", f);
      setSecret({ who: f.email, password: r.temporaryPassword });
      setF({ name: "", email: "", role: "engineer" });
    });
  };
  const resetPassword = (u: User) =>
    act(async () => {
      const r = await api.post<{ temporaryPassword: string }>(
        `/users/${u.id}/reset-password`,
      );
      setSecret({ who: u.email, password: r.temporaryPassword });
    });

  return (
    <>
      <AdminBar here="Users & roles" />
      <PageHead
        title="Users & roles"
        sub="Who can see and do what. Every change is written to the audit log."
      />
      <form className="card stack" onSubmit={create}>
        <h2>Invite user</h2>
        <div className="form">
          <label className="field">
            Full name
            <input
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              required
            />
          </label>
          <label className="field">
            Email
            <input
              type="email"
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
              required
            />
          </label>
          <label className="field">
            Role
            <select
              value={f.role}
              onChange={(e) => setF({ ...f, role: e.target.value })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary">Create user</button>
        </div>
        <p className="muted small">
          OpsX creates a temporary password. The user must change it and set up
          MFA at first sign-in.
        </p>
      </form>
      {secret && (
        <div className="card stack" role="status">
          <strong>Temporary password for {secret.who} — shown once</strong>
          <div className="secret-once">{secret.password}</div>
          <p className="muted small">
            Give it to the user through a safe channel. It stops working once
            they set their own.
          </p>
          <div>
            <button className="btn btn-sm" onClick={() => setSecret(null)}>
              I have copied it
            </button>
          </div>
        </div>
      )}
      <ErrorNote error={error || actionError} />
      {!data && !error && <Loading />}
      {data && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>MFA</th>
                <th>State</th>
                <th>Last sign-in</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((u) => {
                const self = u.id === me?.user.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.name}</strong>
                      {self && <span className="muted small"> (you)</span>}
                      <div className="muted small">{u.email}</div>
                    </td>
                    <td>
                      {self ? (
                        ROLE_LABEL[u.role]
                      ) : (
                        <select
                          aria-label={`Role of ${u.name}`}
                          value={u.role}
                          onChange={(e) =>
                            act(() =>
                              api.patch(`/users/${u.id}`, {
                                role: e.target.value,
                              }),
                            )
                          }
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      <Badge value={u.mfa_enabled ? "ok" : "warn"} />
                    </td>
                    <td>
                      {u.disabled ? (
                        <Badge value="disabled" />
                      ) : u.must_change_password ? (
                        <span className="muted small">temporary password</span>
                      ) : (
                        <Badge value="live" />
                      )}
                    </td>
                    <td className="small">{when(u.last_login_at)}</td>
                    <td>
                      {!self && (
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => resetPassword(u)}
                          >
                            Reset password
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              act(() => api.post(`/users/${u.id}/reset-mfa`))
                            }
                          >
                            Reset MFA
                          </button>
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() =>
                              act(() =>
                                api.patch(`/users/${u.id}`, {
                                  disabled: !u.disabled,
                                }),
                              )
                            }
                          >
                            {u.disabled ? "Enable" : "Disable"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <Section
        title="What each role can do"
        sub="Enforced by the API on every request — not just hidden buttons"
      >
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>Viewer</th>
                <th>Engineer</th>
                <th>SOC Lead</th>
                <th>Admin</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["View dashboards, issues and reports", 1, 1, 1, 1],
                  ["Acknowledge, assign, add notes, record cause", 0, 1, 1, 1],
                  ["Run read-only playbooks, dry runs, discovery", 0, 1, 1, 1],
                  ["Request a change, start lab scenarios", 0, 1, 1, 1],
                  ["Approve or reject a change (never your own)", 0, 0, 1, 1],
                  ["Approve the baseline, start maintenance", 0, 0, 1, 1],
                  ["Customers, audit log, platform health", 0, 0, 1, 1],
                  ["Connections, secrets, certificates, users", 0, 0, 0, 1],
                ] as const
              ).map(([action, ...cells]) => (
                <tr key={action}>
                  <td>{action}</td>
                  {cells.map((c, i) => (
                    <td
                      key={i}
                      className={c ? "tone-ok" : "muted"}
                      aria-label={c ? "allowed" : "not allowed"}
                    >
                      {c ? "✓" : "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted">
          Local accounts with MFA. Company single sign-on (OIDC / SAML) is a
          later phase.
        </p>
      </Section>
    </>
  );
}

interface AuditRow {
  id: string;
  at: string;
  actor_label: string;
  action: string;
  target_type: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

export function Audit() {
  const { data, error } = useLoad(() => api.get<AuditRow[]>("/audit"));
  const [q, setQ] = useState("");
  const rows = useMemo(
    () =>
      (data ?? []).filter(
        (r) =>
          !q ||
          `${r.actor_label} ${r.action} ${JSON.stringify(r.detail)}`
            .toLowerCase()
            .includes(q.toLowerCase()),
      ),
    [data, q],
  );
  return (
    <>
      <AdminBar here="Audit log" />
      <PageHead
        title="Audit log"
        sub="Who did what, when. Append-only — entries cannot be changed or deleted."
        actions={
          <>
            <Link className="btn btn-sm" to="/activity">
              Activity Log (with AWS)
            </Link>
            <input
              aria-label="Filter"
              placeholder="Filter…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </>
        }
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Who</th>
                <th>Action</th>
                <th>Detail</th>
                <th>From</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>
                    {when(r.at)}
                  </td>
                  <td>{r.actor_label}</td>
                  <td className="mono">{r.action}</td>
                  <td className="muted small">
                    {Object.keys(r.detail).length
                      ? JSON.stringify(r.detail)
                      : "—"}
                  </td>
                  <td className="mono muted">{r.ip ?? "—"}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No entries match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

interface PlatformInfo {
  intervalMs: number;
  cycles: Array<{
    bucket: string;
    avg_s: number;
    max_s: number;
    n: number;
    failed: number;
  }>;
  parts: {
    last_check: string | null;
    approved: number;
    splunk: number;
    splunk_bad: number;
    connector_errors: number;
  };
  version: string;
  worker: { ok: boolean; beat: { worker_id: string; age: number } | null };
  migrations: Array<{ filename: string; applied_at: string }>;
  database: { version: string; size: string };
}

export function Platform() {
  const { data, error, reload } = useLoad(() =>
    api.get<PlatformInfo>("/platform"),
  );
  return (
    <>
      <AdminBar here="Platform health" />
      <PageHead
        title="Platform health"
        sub="Is OpsX itself working? If OpsX is blind, it says so."
        actions={
          <button className="btn" onClick={reload}>
            Refresh
          </button>
        }
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="grid4">
            <div className="card kpi">
              <span className="muted small">Version</span>
              <span className="value">{data.version}</span>
            </div>
            <div className="card kpi">
              <span className="muted small">Worker</span>
              <span className="value">
                <Badge value={data.worker.ok ? "ok" : "failed"} />
              </span>
              <span className="muted small">
                {data.worker.beat
                  ? `last heartbeat ${data.worker.beat.age}s ago`
                  : "never seen"}
              </span>
            </div>
            <div className="card kpi">
              <span className="muted small">Database</span>
              <span className="value">{data.database.size}</span>
              <span className="muted small">
                {data.database.version.split(" on ")[0]}
              </span>
            </div>
            <div className="card kpi">
              <span className="muted small">Migrations</span>
              <span className="value">{data.migrations.length}</span>
              <span className="muted small">applied</span>
            </div>
          </div>
          <Section
            title="Worker cycle time · last 24 h"
            sub="Slowest cycle per 10 minutes (target under 60 s) · hatched = no cycle ran (missed)"
            actions={
              <span className="muted small">
                every {Math.round(data.intervalMs / 1000)} s
              </span>
            }
          >
            <Bars
              points={Array.from({ length: 144 }, (_, i) => {
                const t =
                  Math.floor(Date.now() / 600_000) * 600_000 -
                  (143 - i) * 600_000;
                const c = data.cycles.find(
                  (x) => Math.abs(new Date(x.bucket).getTime() - t) < 300_000,
                );
                return {
                  label: new Date(t).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                  value: c ? c.max_s : null,
                  tone: !c
                    ? undefined
                    : c.max_s > 60 || c.failed
                      ? "bad"
                      : c.max_s > 50
                        ? "warn"
                        : "ok",
                };
              })}
              unit="s"
              height={140}
              lines={[{ value: 60, label: "60 s", tone: "warn" }]}
              axis={["-24 h", "-12 h", "now"]}
              ariaLabel="Worker cycle time per 10 minutes"
            />
          </Section>
          <Section title="Parts of OpsX">
            <div className="kvrows">
              <span>Worker</span>
              <span>
                {data.worker.ok
                  ? `running · heartbeat ${data.worker.beat?.age}s ago`
                  : "NOT running"}
              </span>
              <span>Last evaluation</span>
              <span>
                {data.parts.last_check ? when(data.parts.last_check) : "never"}
              </span>
              <span>Checks per cycle</span>
              <span>{data.parts.approved} approved expectations</span>
              <span>Splunk connector</span>
              <span>
                {data.parts.splunk} instance(s)
                {data.parts.splunk_bad
                  ? ` · ${data.parts.splunk_bad} not passing the Doctor`
                  : ""}
              </span>
              <span>Connector errors now</span>
              <span>
                {data.parts.connector_errors} issue(s) with "could not read
                evidence"
              </span>
              <span>Database</span>
              <span>
                {data.database.size} · {data.migrations.length} migrations
              </span>
            </div>
            <p className="small muted">
              Watchdog: a check result older than 15 min counts as Unknown ·
              Stale — never left showing Healthy.
            </p>
          </Section>
          {!data.worker.ok && (
            <div className="alert alert-bad">
              The worker is not running. Nothing will be evaluated until it is
              back — all results must be treated as stale.
            </div>
          )}
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Migration</th>
                  <th>Applied</th>
                </tr>
              </thead>
              <tbody>
                {data.migrations.map((m) => (
                  <tr key={m.filename}>
                    <td className="mono">{m.filename}</td>
                    <td>{when(m.applied_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}

export function Account() {
  const { me, refresh } = useAuth();
  const [done, setDone] = useState(false);
  if (!me) return null;
  return (
    <>
      <PageHead title="My account" />
      <div className="row">
        <section className="card stack grow">
          <h2>Profile</h2>
          <p>
            <strong>{me.user.name}</strong>
          </p>
          <p className="muted">{me.user.email}</p>
          <p>
            Role: <strong>{ROLE_LABEL[me.user.role]}</strong>
          </p>
          <p>
            MFA: <Badge value={me.user.mfaEnabled ? "ok" : "warn"} />
          </p>
          <p className="muted small">
            To reset MFA on a new phone, ask an Admin.
          </p>
        </section>
        <section className="card stack grow">
          <h2>Change password</h2>
          {done && (
            <div className="alert alert-ok">
              Password changed. Your other sessions were signed out.
            </div>
          )}
          <ChangePasswordForm
            onDone={async () => {
              setDone(true);
              await refresh();
            }}
          />
        </section>
      </div>
      <div className="row">
        <MailAccountsCard canSend={me.user.role !== "viewer"} />
      </div>
    </>
  );
}

export function EmailSignIn() {
  return (
    <>
      <AdminBar here="Email sign-in" />
      <MailApps />
    </>
  );
}
