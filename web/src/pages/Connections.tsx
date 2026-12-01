import { useState, type FormEvent } from "react";
import { Plug } from "lucide-react";
import { Link } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Topbar } from "../kit";
import { CONNECTION_TABS } from "./Setup";

interface Check {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
  fingerprint?: string;
}
interface Connection {
  id: string;
  name: string;
  kind: string;
  customer_id: string | null;
  customer_name: string | null;
  host: string | null;
  port: number;
  use_tls: boolean;
  username: string | null;
  has_secret: boolean;
  tls_fingerprint: string | null;
  status: string;
  last_test_at: string | null;
  last_test_result: Check[] | null;
  health: {
    value: { condition: string; actual: string | null; explanation: string };
    observed_at: string;
  } | null;
  last_discovery: {
    status: string;
    started_at: string;
    finished_at: string | null;
    steps: Check[];
  } | null;
}

const KINDS = [
  { key: "splunk", label: "Splunk (REST)", port: 8089 },
  { key: "aws", label: "AWS (read-only: EC2, CloudWatch)", port: 443 },
  { key: "slack", label: "Slack", port: 443 },
  { key: "email", label: "Email sender (SMTP or Microsoft 365)", port: 587 },
  { key: "http", label: "HTTP API (workflows read it)", port: 443 },
  // Execution connections (Workflow Studio): their own credentials, separate from monitoring.
  { key: "ssh", label: "SSH (run allowed commands)", port: 22 },
  { key: "aws_ssm", label: "AWS SSM (run allowed commands)", port: 443 },
];
const EXEC_KINDS = new Set(["ssh", "aws_ssm"]);

export function Doctor({
  checks,
  onTrust,
}: {
  checks: Check[];
  onTrust?: (fingerprint: string) => void;
}) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="doctor">
        {checks.map((c) => (
          <div key={c.name} className={`doc ${c.state}`}>
            <span
              className="row"
              style={{ gap: 6, justifyContent: "space-between" }}
            >
              <strong>{c.name}</strong>
              <Badge value={c.state} />
            </span>
            <span className="muted small">{c.detail}</span>
          </div>
        ))}
      </div>
      {checks
        .filter((c) => c.fix && c.state !== "ok")
        .map((c) => (
          <div
            key={c.name}
            className={`alert ${c.state === "fail" ? "alert-bad" : "alert-warn"}`}
          >
            <strong>{c.name}:</strong> {c.fix}
            {c.fingerprint && (
              <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                <span className="mono small" style={{ wordBreak: "break-all" }}>
                  SHA-256 {c.fingerprint}
                </span>
                {onTrust && c.state === "warn" && (
                  <div>
                    <button
                      className="btn btn-sm"
                      onClick={() => onTrust(c.fingerprint!)}
                    >
                      Trust this certificate
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

// OpsX's own SSM documents (server/src/execution/ssm-documents.ts): each runs one fixed program. The connection stores
// which one it uses; the Connection Doctor checks exactly that document.
const SSM_DOCUMENTS = [
  { name: "OpsX-Diagnostic", label: "OpsX-Diagnostic: allow-listed diagnostic commands" },
  { name: "OpsX-SplunkControl", label: "OpsX-SplunkControl: Splunk start / stop / restart" },
  { name: "OpsX-SplunkConfig", label: "OpsX-SplunkConfig: read-only configuration reader" },
  { name: "OpsX-SplunkConfigApply", label: "OpsX-SplunkConfigApply: approved configuration changes" },
  { name: "OpsX-FileRead", label: "OpsX-FileRead: read-only server file reader" },
  { name: "OpsX-RecoveryExport", label: "OpsX-RecoveryExport: recovery agent (discovery, exports)" },
];

/** An existing connection to edit (what the list returns; the secret is never returned). */
export interface EditableConnection {
  id: string;
  name: string;
  kind: string;
  customer_id: string | null;
  host: string | null;
  port: number;
  use_tls: boolean;
  username: string | null;
  has_secret: boolean;
  settings: Record<string, unknown> | null;
}

export function NewConnection({
  customers,
  onDone,
  initial,
  onCancel,
}: {
  customers: Array<{ id: string; name: string }>;
  onDone: () => void;
  /** Edit this connection instead of adding one: same id, so bindings stay; an empty secret keeps the stored one. */
  initial?: EditableConnection;
  onCancel?: () => void;
}) {
  const s0 = (initial?.settings ?? {}) as Record<string, string | boolean | undefined>;
  const str0 = (k: string) => (typeof s0[k] === "string" ? (s0[k] as string) : "");
  const editing = !!initial;
  const [f, setF] = useState({
    name: initial?.name ?? "",
    kind: initial?.kind ?? "splunk",
    host: initial?.host ?? "",
    port: initial?.port ?? 8089,
    useTls: initial?.use_tls ?? true,
    username: initial?.username ?? "",
    secret: "",
    customerId: initial?.customer_id ?? "",
    region: str0("region"),
    accountId: str0("accountId"),
    roleArn: str0("roleArn"),
    externalId: str0("externalId"),
    document: str0("document") || "OpsX-Diagnostic",
    auth: str0("auth") || "bearer",
    authHeader: str0("authHeader"),
    basePath: str0("basePath"),
    healthPath: str0("healthPath"),
    integration: str0("integration"),
    allowPrivate: s0.allowPrivate === true,
    mailProvider: str0("provider") || "smtp",
    mailFrom: str0("from"),
    mailSecurity: str0("security") || "starttls",
    tenantId: str0("tenantId"),
    clientId: str0("clientId"),
  });
  const customDoc = !SSM_DOCUMENTS.some((d) => d.name === f.document);
  const isMail = f.kind === "email";
  const m365 = isMail && f.mailProvider === "m365";
  const isApi = f.kind === "http";
  const exec = EXEC_KINDS.has(f.kind);
  const ssm = f.kind === "aws_ssm";
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const {
        region,
        accountId,
        roleArn,
        externalId,
        document,
        auth,
        authHeader,
        basePath,
        healthPath,
        integration,
        allowPrivate,
        mailProvider,
        mailFrom,
        mailSecurity,
        tenantId,
        clientId,
        ...base
      } = f;
      const { kind: _kind, ...rest } = base;
      const payload = {
        ...(editing ? rest : base),
        host: exec ? undefined : m365 ? "graph.microsoft.com" : f.host,
        port: m365 ? 443 : f.port,
        customerId: f.customerId || undefined,
        username: f.username || undefined,
        secret: f.secret || undefined,
        settings: isMail
          ? m365
            ? { provider: "m365", from: mailFrom, tenantId, clientId }
            : { provider: "smtp", from: mailFrom, security: mailSecurity }
          : isApi
            ? {
                auth: f.auth,
                authHeader: f.auth === "header" ? f.authHeader : undefined,
                basePath: f.basePath || undefined,
                healthPath: f.healthPath || undefined,
                integration: f.integration || undefined,
                allowPrivate: f.allowPrivate,
              }
            : ssm
              ? {
                  region,
                  accountId,
                  roleArn: roleArn || undefined,
                  externalId: externalId || undefined,
                  document: document.trim() || undefined,
                }
              : undefined,
      };
      if (editing) await api.put(`/connections/${initial!.id}`, { ...payload, customerId: f.customerId || null, username: f.username || null });
      else await api.post("/connections", payload);
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{editing ? `Edit ${initial!.name}` : "Add connection"}</h2>
      {editing && (
        <p className="hint">
          Same connection: servers bound to it, trusted host keys and the set-ups that use it stay. Leave a secret field
          empty to keep the stored one. Changing how OpsX connects resets the Connection Doctor result.
        </p>
      )}
      <div className="form">
        <label className="field">
          Type
          <select
            disabled={editing}
            value={f.kind}
            onChange={(e) =>
              setF({
                ...f,
                kind: e.target.value,
                port:
                  KINDS.find((k) => k.key === e.target.value)?.port ?? f.port,
              })
            }
          >
            {KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Name
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="e.g. SIEM-2 (Splunk)"
            required
          />
        </label>
        {exec && (
          <p className="hint" style={{ gridColumn: "1 / -1" }}>
            Reaches many servers, so it has no host: you choose which servers it
            reaches in Workflow Studio › Servers &amp; access. It can only run
            allow-listed commands, never a shell, and only after its check
            passes.
          </p>
        )}
        {!exec && !m365 && (
          <label className="field">
            Host <span className="hint">hostname or IP, no URL</span>
            <input
              value={f.host}
              onChange={(e) => setF({ ...f, host: e.target.value })}
              required
            />
          </label>
        )}
        {isMail && (
          <>
            <label className="field">
              Send through
              <select
                value={f.mailProvider}
                onChange={(e) => setF({ ...f, mailProvider: e.target.value })}
              >
                <option value="smtp">SMTP relay</option>
                <option value="m365">Microsoft 365 (Graph)</option>
              </select>
            </label>
            <label className="field">
              Sender address
              <input
                type="email"
                value={f.mailFrom}
                placeholder="opsx@example.com"
                onChange={(e) => setF({ ...f, mailFrom: e.target.value })}
                required
              />
            </label>
            {m365 ? (
              <>
                <label className="field">
                  Tenant ID <span className="hint">or the tenant domain</span>
                  <input
                    value={f.tenantId}
                    onChange={(e) => setF({ ...f, tenantId: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  App (client) ID{" "}
                  <span className="hint">
                    app registration with Mail.Send for the sender only
                  </span>
                  <input
                    value={f.clientId}
                    onChange={(e) => setF({ ...f, clientId: e.target.value })}
                    required
                  />
                </label>
                <p className="hint" style={{ gridColumn: "1 / -1" }}>
                  The client secret goes in the secret field below; it is stored
                  sealed and never shown again.
                </p>
              </>
            ) : (
              <label className="field">
                Security
                <select
                  value={f.mailSecurity}
                  onChange={(e) => setF({ ...f, mailSecurity: e.target.value })}
                >
                  <option value="starttls">STARTTLS (port 587)</option>
                  <option value="tls">TLS (port 465)</option>
                  <option value="none">None (lab only)</option>
                </select>
              </label>
            )}
          </>
        )}
        {isApi && (
          <>
            <label className="field">
              Sign-in
              <select
                value={f.auth}
                onChange={(e) => setF({ ...f, auth: e.target.value })}
              >
                <option value="bearer">Bearer token</option>
                <option value="header">API key in a header</option>
                <option value="basic">User and password</option>
                <option value="none">None</option>
              </select>
            </label>
            {f.auth === "header" && (
              <label className="field">
                Header name
                <input
                  value={f.authHeader}
                  placeholder="X-API-Key"
                  onChange={(e) => setF({ ...f, authHeader: e.target.value })}
                  required
                />
              </label>
            )}
            <label className="field">
              Base path <span className="hint">optional, e.g. /api/v2</span>
              <input
                value={f.basePath}
                onChange={(e) => setF({ ...f, basePath: e.target.value })}
              />
            </label>
            <label className="field">
              Health path{" "}
              <span className="hint">
                a GET the Doctor may call, e.g. /status
              </span>
              <input
                value={f.healthPath}
                onChange={(e) => setF({ ...f, healthPath: e.target.value })}
              />
            </label>
            <label className="field">
              For integration package{" "}
              <span className="hint">
                optional package key; then only that package uses it
              </span>
              <input
                value={f.integration}
                placeholder="acme-fw"
                onChange={(e) => setF({ ...f, integration: e.target.value })}
              />
            </label>
            <label className="check" style={{ gridColumn: "1 / -1" }}>
              <input
                type="checkbox"
                checked={f.allowPrivate}
                onChange={(e) => setF({ ...f, allowPrivate: e.target.checked })}
              />{" "}
              Allow a private address (an internal API). Loopback and cloud
              metadata addresses are never allowed.
            </label>
          </>
        )}
        {ssm && (
          <>
            <label className="field">
              Region
              <input
                value={f.region}
                placeholder="eu-north-1"
                onChange={(e) => setF({ ...f, region: e.target.value })}
                required
              />
            </label>
            <label className="field">
              AWS account ID
              <input
                value={f.accountId}
                placeholder="12 digits"
                onChange={(e) => setF({ ...f, accountId: e.target.value })}
                required
              />
            </label>
            <label className="field">
              Role to assume{" "}
              <span className="hint">
                optional; a separate SSM-only role. Empty = OpsX's instance role
              </span>
              <input
                value={f.roleArn}
                placeholder="arn:aws:iam::123456789012:role/OpsX-SSM"
                onChange={(e) => setF({ ...f, roleArn: e.target.value })}
              />
            </label>
            <label className="field">
              External ID <span className="hint">optional</span>
              <input
                value={f.externalId}
                onChange={(e) => setF({ ...f, externalId: e.target.value })}
                autoComplete="off"
              />
            </label>
            <label className="field">
              SSM document{" "}
              <span className="hint">
                which OpsX document this connection runs; the Connection Doctor checks exactly this one
              </span>
              <select
                value={customDoc ? "__other" : f.document}
                onChange={(e) => setF({ ...f, document: e.target.value === "__other" ? "" : e.target.value })}
                required
              >
                {SSM_DOCUMENTS.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.label}
                  </option>
                ))}
                <option value="__other">Another name…</option>
              </select>
            </label>
            {customDoc && (
              <label className="field">
                Document name{" "}
                <span className="hint">it must still be one of OpsX's documents (the Doctor checks its content)</span>
                <input
                  value={f.document}
                  placeholder="OpsX-SplunkConfig"
                  onChange={(e) => setF({ ...f, document: e.target.value })}
                  required
                />
              </label>
            )}
          </>
        )}
        {!ssm && !m365 && (
          <label className="field">
            Port
            <input
              type="number"
              min={1}
              max={65535}
              value={f.port}
              onChange={(e) => setF({ ...f, port: Number(e.target.value) })}
              required
            />
          </label>
        )}
        <label className="field">
          Customer <span className="hint">empty = shared</span>
          <select
            value={f.customerId}
            onChange={(e) => setF({ ...f, customerId: e.target.value })}
          >
            <option value="">Shared (all customers)</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {!ssm && (
          <label className="field">
            Username{" "}
            <span className="hint">
              {f.kind === "ssh"
                ? "a dedicated low-privilege user, e.g. opsx-diag"
                : "read-only account"}
            </span>
            <input
              value={f.username}
              onChange={(e) => setF({ ...f, username: e.target.value })}
              autoComplete="off"
            />
          </label>
        )}
        {f.kind === "ssh" && (
          <label className="field" style={{ gridColumn: "1 / -1" }}>
            Private key{" "}
            <span className="hint">
              {editing ? "leave empty to keep the stored key" : "OpenSSH or PEM; stored encrypted, never shown again"}
            </span>
            <textarea
              className="mono"
              rows={4}
              value={f.secret}
              onChange={(e) => setF({ ...f, secret: e.target.value })}
              spellCheck={false}
              autoComplete="off"
              required={!editing}
            />
          </label>
        )}
        {!exec && (
          <label className="field">
            {f.kind === "slack" ? "Webhook URL" : "Password / token"}{" "}
            <span className="hint">
              {editing && initial?.has_secret
                ? "leave empty to keep the stored one"
                : f.kind === "slack"
                  ? "https://hooks.slack.com/… — host hooks.slack.com, port 443; stored encrypted"
                  : "stored encrypted, never shown again"}
            </span>
            <input
              type="password"
              value={f.secret}
              onChange={(e) => setF({ ...f, secret: e.target.value })}
              autoComplete="new-password"
            />
          </label>
        )}
        {!exec && !isMail && (
          <label className="check">
            <input
              type="checkbox"
              checked={f.useTls}
              onChange={(e) => setF({ ...f, useTls: e.target.checked })}
            />{" "}
            Use TLS
          </label>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="aws-filters">
        <button className="btn btn-primary">{editing ? "Save changes" : "Save connection"}</button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function Connections() {
  const role = useAuth().me?.user.role;
  const isAdmin = role === "admin";
  const canTest = role !== "viewer";
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const list = useLoad(() => api.get<Connection[]>("/connections"));
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );

  const test = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/connections/${id}/test`);
      setOpen(id);
      list.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const trust = async (k: Connection, fingerprint: string) => {
    if (
      !confirm(
        `Trust only this certificate for "${k.name}"?\n\nSHA-256 ${fingerprint}\n\nCompare it with the fingerprint shown on the server itself first.`,
      )
    )
      return;
    setError(null);
    try {
      await api.post(`/connections/${k.id}/trust-certificate`, { fingerprint });
      await test(k.id);
    } catch (err) {
      setError(err);
    }
  };
  const forget = async (k: Connection) => {
    if (
      !confirm(
        `Forget the trusted certificate for "${k.name}"? OpsX stops sending the token until a certificate is trusted again.`,
      )
    )
      return;
    try {
      await api.del(`/connections/${k.id}/trust-certificate`);
      list.reload();
    } catch (err) {
      setError(err);
    }
  };
  const [sent, setSent] = useState<string | null>(null);
  const notifyTest = async (id: string) => {
    setBusy(id);
    setError(null);
    setSent(null);
    try {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const discover = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/connections/${id}/discover`);
      setOpen(id);
      list.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (k: Connection) => {
    if (!confirm(`Delete connection "${k.name}" and its stored secret?`))
      return;
    try {
      await api.del(`/connections/${k.id}`);
      list.reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <Topbar crumbs={["Connections", "Manage"]} tabs={CONNECTION_TABS} />
      <PageHead
        title="Connections"
        sub="Where OpsX reads evidence from. Read-only accounts only."
        actions={
          isAdmin && (
            <button
              className="btn btn-primary"
              onClick={() => setAdding(!adding)}
            >
              {adding ? "Close" : "Add connection"}
            </button>
          )
        }
      />
      {adding && (
        <NewConnection
          customers={customers.data ?? []}
          onDone={() => {
            setAdding(false);
            list.reload();
          }}
        />
      )}
      <div className="alert alert-warn small">
        Connection Doctor checks DNS, network and TLS for real. Splunk
        connections also check login, permission and a test query. Other types
        show "Not run" until their connector is installed — never "OK". OpsX
        only sends credentials to a trusted or pinned certificate.
      </div>
      <ErrorNote error={error || list.error} />
      {!list.data && !list.error && <Loading />}
      {list.data && list.data.length === 0 && (
        <Empty
          icon={<Plug size={22} />}
          title="No connections yet"
          action={
            isAdmin &&
            !adding && (
              <button
                className="btn btn-primary"
                onClick={() => setAdding(true)}
              >
                Add your first connection
              </button>
            )
          }
        >
          Add your SIEM (for example a Splunk server in the AWS lab). OpsX only
          reads — it never changes anything there.
        </Empty>
      )}
      {list.data?.map((k) => (
        <section key={k.id} className="card stack">
          <div className="page-head">
            <div>
              <h2>{k.name}</h2>
              <p className="muted small">
                {KINDS.find((x) => x.key === k.kind)?.label ?? k.kind} ·{" "}
                <span className="mono">
                  {k.host
                    ? `${k.host}:${k.port}`
                    : k.kind === "ssh"
                      ? `servers chosen in Servers & access · port ${k.port}`
                      : "servers chosen in Servers & access"}
                </span>{" "}
                ·{" "}
                {k.use_tls
                  ? k.tls_fingerprint
                    ? "TLS (pinned certificate)"
                    : "TLS"
                  : "no TLS"}{" "}
                · {k.customer_name ?? "shared"} · secret{" "}
                {k.has_secret ? "stored" : "none"} · tested{" "}
                {when(k.last_test_at)}
                {k.last_discovery &&
                  ` · discovered ${when(k.last_discovery.finished_at ?? k.last_discovery.started_at)}`}
              </p>
            </div>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <Badge value={k.status} />
              {canTest && (
                <button
                  className="btn btn-sm"
                  disabled={busy === k.id}
                  onClick={() => test(k.id)}
                >
                  {busy === k.id ? "Testing…" : "Run Connection Doctor"}
                </button>
              )}
              {canTest && k.kind === "splunk" && (
                <button
                  className="btn btn-sm"
                  disabled={
                    busy === k.id ||
                    k.status === "not_tested" ||
                    k.status === "failed"
                  }
                  title={
                    k.status === "ok" || k.status === "partial"
                      ? "Find indexes, rhythm, settings and monitor records, and propose a baseline"
                      : "Pass the Connection Doctor first"
                  }
                  onClick={() => discover(k.id)}
                >
                  {busy === k.id ? "Working…" : "Run discovery"}
                </button>
              )}
              {role !== "viewer" &&
                role !== "engineer" &&
                k.kind === "slack" && (
                  <button
                    className="btn btn-sm"
                    disabled={busy === k.id}
                    onClick={() => notifyTest(k.id)}
                  >
                    {sent === k.id ? "Sent ✓" : "Send test message"}
                  </button>
                )}
              {(k.last_test_result || k.last_discovery) && (
                <button
                  className="btn btn-sm"
                  onClick={() => setOpen(open === k.id ? null : k.id)}
                >
                  {open === k.id ? "Hide result" : "Show result"}
                </button>
              )}
              {isAdmin && k.tls_fingerprint && (
                <button className="btn btn-sm" onClick={() => forget(k)}>
                  Forget certificate
                </button>
              )}
              {isAdmin && (
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() => remove(k)}
                >
                  Delete
                </button>
              )}
            </div>
          </div>
          {k.health && (
            <p className="row small" style={{ gap: 8, alignItems: "center" }}>
              <span className="muted">Splunk health report</span>
              <Badge value={k.health.value.condition} />
              <span className="muted">
                {k.health.value.condition === "healthy" ? (
                  k.health.value.explanation
                ) : (
                  <Link to="/issues">{k.health.value.explanation}</Link>
                )}{" "}
                · read {when(k.health.observed_at)}
              </span>
            </p>
          )}
          {open === k.id && k.last_test_result && (
            <Doctor
              checks={k.last_test_result}
              onTrust={isAdmin ? (fp) => trust(k, fp) : undefined}
            />
          )}
          {open === k.id && k.last_discovery && (
            <div className="stack" style={{ gap: 8 }}>
              <h3 className="small">
                Discovery · <Badge value={k.last_discovery.status} />{" "}
                <span className="muted">
                  {when(k.last_discovery.finished_at)}
                </span>
              </h3>
              <Doctor checks={k.last_discovery.steps} />
              <p className="muted small">
                Proposals appear on each customer's <strong>Baseline</strong>{" "}
                tab for approval.
              </p>
            </div>
          )}
        </section>
      ))}
    </>
  );
}
