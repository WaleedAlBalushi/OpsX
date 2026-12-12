// The form that adds or edits a technical connection and shows the Connection Doctor's answer.
import { useState, type FormEvent } from "react";
import { api } from "../api";
import { ErrorNote } from "../ui";

const KINDS = [
  { key: "splunk", label: "Splunk (REST)", port: 8089 },
  { key: "aws", label: "AWS (read-only: EC2, CloudWatch)", port: 443 },
  { key: "email", label: "Email sender (SMTP or Microsoft 365)", port: 587 },
  { key: "http", label: "HTTP API (workflows read it)", port: 443 },
  // Execution connections (Workflow Studio): their own credentials, separate from monitoring.
  { key: "ssh", label: "SSH (run allowed commands)", port: 22 },
  { key: "aws_ssm", label: "AWS SSM (run allowed commands)", port: 443 },
];
const EXEC_KINDS = new Set(["ssh", "aws_ssm"]);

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
            Password / token{" "}
            <span className="hint">
              {editing && initial?.has_secret
                ? "leave empty to keep the stored one"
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

