import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Segmented } from "../kit";
import { ErrorNote, useLoad } from "../ui";
import { Tag } from "../console/deck";
import { fmt } from "./ChangeShared";

// Approval & Notifications (Change Management C7): who decides, who is told, which mailbox sends, a preview of the
// exact emails, and what each send returned. Notified people only read the request; approving stays with OpsX
// SOC leads and admins signed in with MFA. API: /api/changes/channels/senders, PUT /api/changes/:id/recipients,
// POST /api/changes/:id/send/preview|now|slack, GET /api/changes/:id/messages.

export interface Sender {
  key: string;
  kind: "org" | "account";
  label: string;
  from: string;
  ready: boolean;
  problem: string | null;
  isDefault: boolean;
}
export interface Approver {
  id: string;
  name: string;
  email?: string;
  role: string;
}
export interface Recipients {
  approverId: string;
  notifyTo: string;
  notifyCc: string;
  mailSender: string;
}
interface Mail {
  to: string[];
  cc?: string[];
  subject: string;
  html: string;
  text: string;
}
export interface Preview {
  from: string | null;
  approval: Mail | null;
  notification: Mail | null;
  problems: string[];
}
interface Message {
  id: string;
  version: number;
  kind: "approval" | "notification";
  sender: string;
  from_address: string;
  to_addrs: string[];
  cc_addrs: string[];
  subject: string;
  status: "accepted" | "failed";
  result: string | null;
  error: string | null;
  sent_at: string;
  sent_by_name: string | null;
  approver_name: string | null;
  link_used_at: string | null;
  link_expires_at: string | null;
}

export const split = (v: string) =>
  v
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

export const recipientsBody = (r: Recipients) => ({
  notifyTo: split(r.notifyTo),
  notifyCc: split(r.notifyCc),
  mailSender: r.mailSender || null,
});

export function useSenders() {
  return useLoad(() => api.get<Sender[]>("/changes/channels/senders"));
}

// The editable part, used in the request form and on a submitted request.
export function RecipientsEditor({
  value,
  onChange,
  approvers,
  senders,
  lockApprover = false,
}: {
  value: Recipients;
  onChange: (r: Recipients) => void;
  approvers: Approver[];
  senders: Sender[] | null;
  // On a submitted request the approver is part of its content: changed only by "Change and resubmit".
  lockApprover?: boolean;
}) {
  const set = (k: keyof Recipients) => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value });
  const def = senders?.find((s) => s.isDefault);
  return (
    <div className="form">
      <label className="field">
        Approver{" "}
        <span className="hint">
          an OpsX SOC lead or admin; gets the email with decision buttons
        </span>
        <select
          value={value.approverId}
          onChange={set("approverId")}
          disabled={lockApprover}
        >
          <option value="">Any SOC lead or admin (no approval email)</option>
          {approvers.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.role === "admin" ? "admin" : "SOC lead"})
              {a.email ? ` · ${a.email}` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Send from
        <select value={value.mailSender} onChange={set("mailSender")}>
          <option value="">
            {def
              ? `Organization default · ${def.from}`
              : "Organization default (none set up)"}
          </option>
          {(senders ?? []).map((s) => (
            <option key={s.key} value={s.key} disabled={!s.ready}>
              {s.label}
              {s.ready ? "" : " — not ready"}
            </option>
          ))}
        </select>
        {senders && !senders.some((s) => s.kind === "account") && (
          <span className="hint">
            To send from your own mailbox, connect it in{" "}
            <Link to="/account">My account</Link>.
          </span>
        )}
      </label>
      <label className="field" style={{ gridColumn: "1 / -1" }}>
        Notify (To){" "}
        <span className="hint">
          addresses separated by commas; they read the request, they can't
          approve it
        </span>
        <input
          value={value.notifyTo}
          onChange={set("notifyTo")}
          placeholder="ops-team@example.com, owner@example.com"
        />
      </label>
      <label className="field" style={{ gridColumn: "1 / -1" }}>
        CC
        <input
          value={value.notifyCc}
          onChange={set("notifyCc")}
          placeholder="Optional"
        />
      </label>
    </div>
  );
}

// The emails exactly as they will be sent, in a sandboxed frame (no scripts, no navigation).
export function EmailPreview({
  p,
  changeId,
  stamp,
}: {
  p: Preview;
  changeId: string;
  // Changes on each preview, so the frame reloads.
  stamp: number;
}) {
  const kinds = [
    ...(p.approval ? [{ key: "approval" as const, label: "Approver" }] : []),
    ...(p.notification
      ? [{ key: "notification" as const, label: "Notified people" }]
      : []),
  ];
  const [tab, setTab] = useState<"approval" | "notification">(
    kinds[0]?.key ?? "approval",
  );
  const m = tab === "approval" ? p.approval : p.notification;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {p.problems.length > 0 && (
        <ul className="cm-note small" style={{ margin: 0 }}>
          {p.problems.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {kinds.length === 0 && (
        <p className="muted small">
          Nobody to email yet: choose an approver or add recipients.
        </p>
      )}
      {kinds.length > 1 && (
        <Segmented
          label="Which email"
          options={kinds}
          value={tab}
          onChange={setTab}
        />
      )}
      {m && (
        <>
          <p className="small">
            <span className="muted">From</span> {p.from ?? "—"} ·{" "}
            <span className="muted">To</span> {m.to.join(", ") || "—"}
            {m.cc?.length ? (
              <>
                {" "}
                · <span className="muted">CC</span> {m.cc.join(", ")}
              </>
            ) : null}
            <br />
            <span className="muted">Subject</span> {m.subject}
          </p>
          <iframe
            className="cm-mail"
            title={`Preview: ${m.subject}`}
            sandbox=""
            src={`/api/changes/${changeId}/send/preview.html?kind=${tab}&t=${stamp}`}
          />
          {tab === "approval" && (
            <p className="muted small">
              In the real email each button carries a single-use link for this
              approver only; it opens OpsX, where they sign in with MFA and
              confirm.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// What OpsX sent for a change and what each mail service answered.
export function DeliveryLog({
  changeId,
  reload,
}: {
  changeId: string;
  reload: number;
}) {
  const list = useLoad(
    () => api.get<Message[]>(`/changes/${changeId}/messages`),
    [changeId, reload],
  );
  if (list.error) return <ErrorNote error={list.error} />;
  if (!list.data) return null;
  if (list.data.length === 0)
    return <p className="muted small">No email sent for this request yet.</p>;
  return (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>Sent</th>
            <th>Email</th>
            <th>Recipients</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {list.data.map((m) => (
            <tr key={m.id}>
              <td className="small">
                {fmt(m.sent_at)}
                <br />
                <span className="muted">
                  by {m.sent_by_name ?? "—"} · v{m.version}
                </span>
              </td>
              <td className="small">
                {m.kind === "approval" ? "Approval request" : "Notification"}
                <br />
                <span className="muted">from {m.from_address}</span>
              </td>
              <td className="small">
                {m.to_addrs.join(", ")}
                {m.cc_addrs.length > 0 && (
                  <span className="muted"> · cc {m.cc_addrs.join(", ")}</span>
                )}
              </td>
              <td className="small">
                {m.status === "accepted" ? (
                  <Tag tone="ok">Accepted</Tag>
                ) : (
                  <Tag tone="bad">Failed</Tag>
                )}{" "}
                <span className="muted">{m.result ?? m.error}</span>
                {m.kind === "approval" && m.status === "accepted" && (
                  <>
                    <br />
                    <span className="muted">
                      {m.link_used_at
                        ? `link used ${fmt(m.link_used_at)}`
                        : m.link_expires_at &&
                            new Date(m.link_expires_at) < new Date()
                          ? "link expired"
                          : `link valid until ${fmt(m.link_expires_at)}`}
                    </span>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        “Accepted” means the mail service took the email; OpsX can't see the
        recipient's inbox. Bounces arrive in the sender's mailbox.
      </p>
    </div>
  );
}

// On a submitted request: recipients (editable while it waits), preview, send, Slack, and the delivery log.
export function ApprovalNotifications({
  c,
  canSend,
}: {
  c: {
    id: string;
    status: string;
    approver_id: string | null;
    notify_to: string[];
    notify_cc: string[];
    mail_sender: string | null;
  };
  canSend: boolean;
}) {
  const senders = useSenders();
  const assets = useLoad(() =>
    api.get<{ approvers: Approver[] }>("/changes/assets"),
  );
  const approvers = assets.data?.approvers ?? [];
  const slack = useLoad(() =>
    api.get<{ slack: Array<{ id: string; name: string }> }>(
      "/changes/channels/status",
    ),
  );
  const [r, setR] = useState<Recipients>({
    approverId: c.approver_id ?? "",
    notifyTo: c.notify_to.join(", "),
    notifyCc: c.notify_cc.join(", "),
    mailSender: c.mail_sender ?? "",
  });
  const [edit, setEdit] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [stamp, setStamp] = useState(0);
  const [slackId, setSlackId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);
  const waiting = c.status === "requested";
  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const m = await f();
      if (m) setMsg(m);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      setN((x) => x + 1);
    }
  };
  const saveRecipients = () =>
    api.put(`/changes/${c.id}/recipients`, recipientsBody(r));
  const approverName =
    approvers.find((a) => a.id === r.approverId)?.name ?? null;
  return (
    <section className="card stack">
      <div className="section-head">
        <div>
          <h2>Approval & notifications</h2>
          <p className="muted small">
            The request waits in Pending approvals either way. Emails bring
            people to it; only an OpsX SOC lead or admin, signed in with MFA,
            can decide.
          </p>
        </div>
      </div>
      {canSend && waiting && edit ? (
        <RecipientsEditor
          value={r}
          onChange={setR}
          approvers={approvers}
          senders={senders.data ?? null}
          lockApprover
        />
      ) : (
        <p className="small">
          <span className="muted">Approver</span>{" "}
          {approverName ?? "any SOC lead or admin"} ·{" "}
          <span className="muted">Notify</span> {r.notifyTo || "nobody"}
          {r.notifyCc && (
            <>
              {" "}
              · <span className="muted">CC</span> {r.notifyCc}
            </>
          )}{" "}
          · <span className="muted">From</span>{" "}
          {senders.data?.find((s) => s.key === r.mailSender)?.label ??
            "organization default"}
        </p>
      )}
      {canSend && waiting && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {edit ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await saveRecipients();
                  setEdit(false);
                  return "Recipients saved.";
                })
              }
            >
              Save recipients
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setEdit(true)}
            >
              Change recipients
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (edit) await saveRecipients();
                setPreview(
                  await api.post<Preview>(`/changes/${c.id}/send/preview`, {}),
                );
                setStamp(Date.now());
              })
            }
          >
            {edit ? "Save and preview" : "Preview emails"}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || edit}
            onClick={() =>
              run(async () => {
                const out = await api.post<{
                  results: Array<{ kind: string; ok: boolean; error?: string }>;
                }>(`/changes/${c.id}/send/now`, {});
                const bad = out.results.filter((x) => !x.ok);
                return bad.length
                  ? `Sent with problems: ${bad.map((b) => b.error).join("; ")}`
                  : `Sent: ${out.results.length} email(s).`;
              })
            }
          >
            Send now
          </button>
          {(slack.data?.slack.length ?? 0) > 0 && (
            <>
              <select
                aria-label="Slack connection"
                value={slackId}
                onChange={(e) => setSlackId(e.target.value)}
              >
                <option value="">Post to Slack…</option>
                {slack.data!.slack.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || !slackId}
                onClick={() =>
                  run(async () => {
                    await api.post(`/changes/${c.id}/send/slack`, {
                      connectionId: slackId,
                    });
                    return "Posted to Slack.";
                  })
                }
              >
                Post
              </button>
            </>
          )}
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
      <ErrorNote error={error ?? senders.error} />
      {preview && <EmailPreview p={preview} changeId={c.id} stamp={stamp} />}
      <span className="dk-label">Delivery</span>
      <DeliveryLog changeId={c.id} reload={n} />
    </section>
  );
}
